import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createSubmission, leadValues } from '../../src/one/leads.ts';

function values(city = '上海', talent = '创始人业务助理', description = '忽略') {
  const form = new FormData();
  form.set('city', city);
  form.set('talentDesc', description);
  form.set('talent', talent);
  form.set('company', ' 演示企业 ');
  form.set('title', ' ');
  form.set('table', 'ignored');
  return leadValues(form);
}

test('页面只提交有效的业务值，忽略隐藏描述和额外字段', () => {
  assert.deepEqual(values(), { talent: '创始人业务助理', company: '演示企业', city: '上海' });
  assert.equal(values('上海', '高潜年轻人（具体描述）', ' 运营 ').talentDesc, '运营');
});

async function checkRetries(t: TestContext) {
  const submit = createSubmission();
  const posts: Record<string, string>[] = [];
  let tickets = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url === '/api/lead-form') return Response.json({ formToken: 'ticket-' + ++tickets });
    assert.equal(url, '/api/leads');
    const data = JSON.parse(String(options.body));
    posts.push(data);
    if (posts.length === 1) throw Error('timeout');
    return Response.json({ ok: true, submissionId: data.requestId });
  });
  assert.match(await submit(values()), /保留页面/);
  assert.equal(await submit(values(' 上海 ', '创始人业务助理', '已切换')), null);
  assert.equal(await submit(values('杭州')), null);
  for (const { requestId } of posts) {
    assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
  assert.equal(posts[0].requestId, posts[1].requestId);
  assert.notEqual(posts[0].formToken, posts[1].formToken);
  assert.notEqual(posts[1].requestId, posts[2].requestId);
}

test('网络中断后换票不换编号，城市更改后使用新编号', checkRetries);

test('没有 randomUUID 时仍生成 UUID v4，重试换票不换编号', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(crypto, 'randomUUID', descriptor);
    else Reflect.deleteProperty(crypto, 'randomUUID');
  });
  await checkRetries(t);
});

test('拒绝空票据、代理首页、错误回执，并按限频时间提示', async t => {
  const submit = createSubmission();
  const responses = [
    Response.json({ formToken: ' ' }),
    new Response('<html>error</html>'),
    Response.json({ ok: false }),
    Response.json({ ok: true, submissionId: 'wrong' }),
    new Response(null, { status: 429, headers: { 'Retry-After': '23' } }),
  ];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/api/lead-form' && responses.length < 5) return Response.json({ formToken: 'ticket' });
    return responses.shift();
  });
  assert.match(await submit(values()), /不可用/);
  for (let i = 0; i < 3; i++) assert.match(await submit(values()), /未能确认/);
  assert.match(await submit(values()), /23 秒/);
  assert.equal(responses.length, 0);
});
