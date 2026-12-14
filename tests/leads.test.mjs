import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../server/config.mjs';
import { toFields, validSchema } from '../server/fields.mjs';
import { mockConfig } from '../server/mock.mjs';

const env = {
  PUBLIC_ORIGIN: 'https://example.test', FORM_SIGNING_SECRET: 's'.repeat(32),
  FEISHU_APP_ID: 'cli_example', FEISHU_APP_SECRET: 'never-log-this',
  FEISHU_BASE_TOKEN: 'newBase', FEISHU_TABLE_ID: 'tblNew',
};

test('飞书应用和收件表仅由服务端四个飞书变量指定', () => {
  const config = readConfig(env);
  assert.equal(config.appId, env.FEISHU_APP_ID);
  assert.equal(config.appSecret, env.FEISHU_APP_SECRET);
  assert.equal(config.base, env.FEISHU_BASE_TOKEN);
  assert.equal(config.table, env.FEISHU_TABLE_ID);
  const other = readConfig({ ...env, FEISHU_TABLE_ID: 'tblOther' });
  assert.equal(other.table, 'tblOther');
  assert.equal(other.base, config.base);
});

test('启动时拒绝必填项缺失、标识格式错误或无效的服务配置', () => {
  assert.equal(readConfig(env).origin, env.PUBLIC_ORIGIN);
  for (const key of Object.keys(env)) {
    assert.throws(() => readConfig({ ...env, [key]: '' }), new RegExp(key));
  }
  for (const override of [
    { FEISHU_APP_ID: 'invalid' }, { FEISHU_TABLE_ID: 'invalid' }, { FEISHU_APP_SECRET: ' ' },
    { FEISHU_BASE_TOKEN: '../other' }, { PUBLIC_ORIGIN: 'https://example.test/path' },
    { PUBLIC_ORIGIN: 'not-a-url' }, { PUBLIC_ORIGIN: 'https://user@example.test' },
    { PORT: '65536' }, { FORM_SIGNING_SECRET: 'short' }, { TRUSTED_PROXY_IP: '*' },
    { FEISHU_APP_SECRET: env.FORM_SIGNING_SECRET },
  ]) assert.throws(() => readConfig({ ...env, ...override }), error => !error.message.includes(env.FEISHU_APP_SECRET));
});

test('模拟模式不复用传入的飞书变量，只允许本地来源', () => {
  const local = mockConfig({ ...env, PUBLIC_ORIGIN: 'http://localhost:5178' });
  for (const key of ['appId', 'appSecret', 'base', 'table', 'signingSecret']) {
    assert.notEqual(local[key], readConfig(env)[key]);
  }
  assert.throws(() => mockConfig(env));
});

const lead = {
  talent: '高潜年轻人（具体描述）', company: ' 示例公司 ', city: '上海',
  scale: '50-200 人', wechat: '00123', name: '联系人',
};
const expected = {
  '想找什么样的人': lead.talent, '企业名称': '示例公司', '城市': '上海',
  '企业规模': lead.scale, '微信联系方式': '00123', '联系人姓名': '联系人',
};

test('仅写入八列，保留换行及前导零，人才描述直接拼接，切回第一项忽略隐藏值', () => {
  assert.deepEqual(toFields({ ...lead, title: ' ', note: '' }), expected);
  assert.deepEqual(toFields({ ...lead, talentDesc: ' 运营 ', title: '经理', note: '甲\n乙', fields: { 其他: 1 } }), {
    ...expected, '想找什么样的人': lead.talent + '运营', '联系人职称': '经理', '想找的人才 · 补充说明': '甲\n乙',
  });
  assert.deepEqual(toFields({ ...lead, talent: '创始人业务助理', talentDesc: '不写' }), {
    ...expected, '想找什么样的人': '创始人业务助理',
  });
});

test('必填、长度边界、类型、控制字符和枚举均由服务端校验', () => {
  for (const key of Object.keys(lead)) {
    for (const value of [undefined, ' ', null, 123, ['test']]) assert.equal(toFields({ ...lead, [key]: value }), null);
  }
  for (const [key, max] of Object.entries({ talentDesc: 80, company: 60, city: 30, wechat: 40, name: 20, title: 30, note: 300 })) {
    assert.ok(toFields({ ...lead, [key]: '测'.repeat(max) }));
    assert.equal(toFields({ ...lead, [key]: '测'.repeat(max + 1) }), null);
  }
  for (const scale of ['50 人以下', '50-200 人', '200-1000 人', '1000 人以上']) {
    assert.equal(toFields({ ...lead, scale })['企业规模'], scale);
  }
  for (const override of [{ scale: '50人以下' }, { talent: '其他' }, { note: 'a\u0000b' }, { title: 4 }]) {
    assert.equal(toFields({ ...lead, ...override }), null);
  }
});

test('即使选填为空也要求八列齐全，企业规模单选须包含四个原选项', () => {
  const columns = [...Object.keys(expected), '联系人职称', '想找的人才 · 补充说明'];
  const items = columns.map(field_name => ({ field_name, type: 1 }));
  assert.ok(validSchema(items));
  assert.ok(!validSchema(items.slice(0, -1)));
  items[3].type = 3;
  assert.ok(!validSchema(items));
  items[3].property = { options: ['50 人以下', '50-200 人', '200-1000 人', '1000 人以上'].map(name => ({ name })) };
  assert.ok(validSchema(items));
  items[0].type = 3;
  assert.ok(!validSchema(items));
});
