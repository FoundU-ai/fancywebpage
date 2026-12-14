import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createLeadServer } from '../server/leads.mjs';
import { createWriter } from '../server/feishu.mjs';
import { columns } from '../server/fields.mjs';
import { mockConfig } from '../server/mock.mjs';

const config = mockConfig({});
const headers = { Origin: config.origin, 'Content-Type': 'application/json' };
const lead = { talent: '创始人业务助理', company: '示例', city: '杭州', scale: '50 人以下', wechat: 'private-contact', name: '示例人' };
const items = Object.values(columns).map(field_name => ({ field_name, type: 1 }));
const ok = data => Response.json({ code: 0, data });
const fixtures = {
  auth: () => Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 }),
  fields: () => ok({ items, has_more: false }),
  record: () => ok({ record: { record_id: 'test-record' } }),
};

async function setup(t, overrides = {}, trustedProxy = '') {
  const calls = [], logs = [];
  let time = Date.now();
  const server = createLeadServer({ ...config, trustedProxy }, {
    now: () => time,
    log: entry => logs.push(entry),
    fetchImpl: async (url, init) => {
      const { pathname } = new URL(url);
      const stage = pathname.endsWith('/internal') ? 'auth' : pathname.endsWith('/fields') ? 'fields' : 'record';
      calls.push({ stage, url, ...init });
      return (overrides[stage] ?? fixtures[stage])(url, init);
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const request = (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
  const ticket = async () => (await (await request('/api/lead-form')).json()).formToken;
  const post = async (values = {}, extra = {}) => request('/api/leads', {
    method: 'POST', headers: { ...headers, ...extra },
    body: JSON.stringify({ ...lead, formToken: await ticket(), requestId: randomUUID(), ...values }),
  });
  return { request, post, ticket, calls, logs, advance: ms => { time += ms; } };
}

test('探活、票据、404、405 均不调用飞书，禁止缓存和跨域', async t => {
  const { request, calls } = await setup(t);
  for (const [path, method, status] of [
    ['/api/health', 'GET', 200], ['/api/lead-form', 'GET', 200], ['/api/leads', 'GET', 405],
    ['/api/health', 'POST', 405], ['/api/other', 'GET', 404], ['/', 'GET', 404],
  ]) {
    const res = await request(path, { method });
    assert.equal(res.status, status);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.match(res.headers.get('content-type'), /application\/json/);
    if (path === '/api/health' && method === 'GET') assert.deepEqual(await res.json(), { ok: true });
  }
  assert.equal(calls.length, 0);
});

test('拒绝来源错误、非 JSON、已声明或分块超长请求、伪造和过期票据', async t => {
  const { request, post, ticket, advance, calls } = await setup(t);
  for (const [body, extra, status] of [
    ['{}', {}, 403], ['{}', { ...headers, Origin: 'https://other.test' }, 403],
    ['{}', { ...headers, 'Content-Type': 'text/plain' }, 415], ['{', headers, 400],
    ['测'.repeat(5400), headers, 413], [(async function* () { yield 'x'.repeat(16000); yield 'x'; })(), headers, 413],
  ]) {
    const res = await request('/api/leads', { method: 'POST', headers: extra, body, duplex: 'half' });
    assert.equal(res.status, status);
    assert.equal((await res.json()).ok, false);
  }
  const token = await ticket();
  for (const invalid of [{ requestId: 'invalid' }, { company: '' }, { formToken: token + 'x' }, { formToken: token.replace(/\.[^.]+$/, '.' + 'x'.repeat(43)) }]) {
    assert.equal((await post(invalid)).status, 400);
  }
  advance(7200000);
  assert.equal((await (await post({ formToken: token })).json()).code, 'expired');
  assert.equal(calls.length, 0);
});

test('写入唯一专属表，忽略客户端目标，分页检查列并按各自有效期缓存', async t => {
  const { post, calls, advance } = await setup(t, {
    fields: url => new URL(url).searchParams.get('page_token') === 'next+/='
      ? ok({ items: items.slice(4), has_more: false })
      : ok({ items: items.slice(0, 4), has_more: true, page_token: 'next+/=' }),
  });
  const requestId = randomUUID();
  const res = await post({ requestId, FEISHU_BASE_TOKEN: 'oldBase', table: 'tblOther', fields: { 错列: '非业务字段' } });
  assert.deepEqual(await res.json(), { ok: true, submissionId: requestId });
  assert.equal((await post()).status, 200);
  advance(60_001);
  assert.equal((await post()).status, 200);
  advance(6840_000);
  assert.equal((await post()).status, 200);
  assert.deepEqual(calls.map(c => c.stage), ['auth', 'fields', 'fields', 'record', 'record', 'fields', 'fields', 'record', 'auth', 'fields', 'fields', 'record']);
  const root = 'https://open.feishu.cn/open-apis';
  for (const call of calls) {
    assert.equal(call.redirect, 'error');
    if (call.stage === 'auth') {
      assert.equal(call.url, root + '/auth/v3/tenant_access_token/internal');
      assert.deepEqual(JSON.parse(call.body), { app_id: config.appId, app_secret: config.appSecret });
    } else {
      const endpoint = call.stage === 'record' ? '/records?' : '/fields?';
      assert.ok(call.url.startsWith(root + '/bitable/v1/apps/mock/tables/tblMock' + endpoint));
      assert.equal(call.headers.Authorization, 'Bearer test-token');
    }
  }
  assert.ok(calls[3].url.endsWith('?client_token=' + requestId));
  assert.deepEqual(Object.keys(JSON.parse(calls[3].body)), ['fields']);
  assert.equal(Object.keys(JSON.parse(calls[3].body).fields).length, 6);
});

test('人才单选表分别写入选项与描述，缓存刷新后按新的文本列写入', async t => {
  const desc = '想找什么样的人-高潜年轻人（具体描述）-补充内容';
  const detailed = '高潜年轻人（具体描述）';
  const select = (field_name, names) => ({ field_name, type: 3, property: { options: names.map(name => ({ name })) } });
  const single = [
    ...items.filter(f => ![columns.talent, columns.scale].includes(f.field_name)),
    select(columns.talent, ['创始人业务助理', detailed, '其他']),
    select(columns.scale, ['50 人以下', '50-200 人', '200-1000 人', '1000 人以上']),
    { field_name: desc, type: 1 },
  ];
  let schema = single;
  const { post, calls, advance } = await setup(t, { fields: () => ok({ items: schema, has_more: false }) });
  const submit = async values => {
    assert.equal((await post(values)).status, 200);
    return JSON.parse(calls.at(-1).body).fields;
  };
  const assistant = await submit({ talentDesc: '忽略历史输入' });
  assert.equal(assistant[columns.talent], '创始人业务助理');
  assert.equal(Object.hasOwn(assistant, desc), false);
  const input = { talent: detailed, talentDesc: ' 3 年运营经验 ', note: '需出差\n可远程', [desc]: '忽略额外字段' };
  assert.deepEqual(await submit(input), {
    ...assistant, [columns.talent]: detailed, [desc]: '3 年运营经验', [columns.note]: input.note,
  });
  assert.deepEqual(await submit({ talent: detailed, talentDesc: '  ' }), { ...assistant, [columns.talent]: detailed });
  assert.equal(calls.filter(c => c.stage === 'fields').length, 1);

  advance(60_001);
  schema = items;
  assert.deepEqual(await submit(input), {
    ...assistant, [columns.talent]: detailed + '3 年运营经验', [columns.note]: input.note,
  });
});

test('鉴权或列异常时不写入，不向日志和客户端泄露凭证、原文与联系方式', async t => {
  for (const [stage, handler, status] of [
    ['auth', () => Response.json({ code: 1001, msg: 'sensitive' }), 502],
    ['auth', () => Response.json({ code: 0, expire: 7200 }), 502],
    ['fields', () => ok({ items: items.slice(1) }), 503],
    ['fields', () => ok({ items, has_more: true }), 503],
    ['fields', () => { throw Error('sensitive'); }, 502],
  ]) {
    const { post, calls, logs } = await setup(t, { [stage]: handler });
    const res = await post();
    assert.equal(res.status, status);
    assert.ok(!calls.some(c => c.stage === 'record'));
    assert.equal(logs[0].stage, stage);
    assert.doesNotMatch(JSON.stringify([logs, await res.json()]), /sensitive|test-token|private-contact|mock-only/);
  }
});

test('严格检查 HTTP、业务码和记录 ID，未确认不重发，手动重试复用 client_token', async t => {
  const attempts = [
    () => Response.json({ code: 0, data: { record: { record_id: 'id' } } }, { status: 500 }),
    () => Response.json({ code: 1001, msg: 'sensitive' }),
    () => ok({ record: { record_id: '   ' } }),
    () => new Response('<html>unexpected</html>'),
    () => { throw Error('network'); },
    fixtures.record,
  ];
  const { post, calls, logs } = await setup(t, { record: () => attempts.shift()() });
  const requestId = randomUUID();
  for (let i = 1; i <= 6; i++) {
    const res = await post({ requestId });
    assert.equal(res.status, i === 6 ? 200 : 502);
    const writes = calls.filter(c => c.stage === 'record');
    assert.equal(writes.length, i);
    assert.ok(writes.every(c => c.url.endsWith('client_token=' + requestId)));
  }
  assert.equal(logs[1].upstreamCode, 1001);
  assert.equal(logs[2].code, 'unconfirmed');
});

test('超过总预算立即终止，不再发起上游请求', async () => {
  let called = false;
  const write = createWriter(config, { fetchImpl: () => { called = true; } });
  await assert.rejects(write({}, randomUUID(), AbortSignal.abort()), { status: 504 });
  assert.equal(called, false);
});

test('并发预占三个名额，合并取令牌，忽略伪造转发头，60 秒后可再提交', async t => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const { post, calls, advance } = await setup(t, { auth: async () => { await hold; return fixtures.auth(); } });
  const requests = [1, 2, 3, 4].map(i => post({}, { 'X-Real-IP': '192.0.2.' + i }));
  const timeout = setTimeout(release, 3000);
  const blocked = await Promise.race(requests);
  clearTimeout(timeout);
  release();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '25');
  assert.equal((await Promise.all(requests)).filter(res => res.ok).length, 3);
  assert.equal(calls.filter(c => c.stage === 'auth').length, 1);
  assert.equal(calls.filter(c => c.stage === 'fields').length, 1);
  assert.equal((await post()).headers.get('retry-after'), '60');
  advance(60_000);
  assert.equal((await post()).status, 200);
});

test('仅受信代理传入的 X-Real-IP 参与限频', async t => {
  const { post } = await setup(t, {}, '127.0.0.1');
  for (const i of [1, 1, 1, 2]) assert.equal((await post({}, { 'X-Real-IP': '192.0.2.' + i })).status, 200);
  assert.equal((await post({}, { 'X-Real-IP': '192.0.2.1' })).status, 429);
});
