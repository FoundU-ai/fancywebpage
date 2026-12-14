import { randomBytes } from 'node:crypto';
import { columns } from './fields.mjs';
import { readConfig } from './config.mjs';

// 模拟模式只接受本地来源，使用独立的虚构参数，不向网络发出任何飞书请求。
export function mockConfig({ PUBLIC_ORIGIN = 'http://localhost:5173', PORT }) {
  const config = readConfig({
    HOST: '127.0.0.1', PORT, PUBLIC_ORIGIN,
    FORM_SIGNING_SECRET: randomBytes(32).toString('hex'),
    FEISHU_APP_ID: 'cli_mock', FEISHU_APP_SECRET: 'mock-only',
    FEISHU_BASE_TOKEN: 'mock', FEISHU_TABLE_ID: 'tblMock',
  });
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.origin).hostname)) {
    throw new Error('模拟服务仅允许本地 PUBLIC_ORIGIN');
  }
  return config;
}

export function mockFetch() {
  let first = true;
  return async url => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/tenant_access_token/internal')) {
      return Response.json({ code: 0, tenant_access_token: 'mock', expire: 7200 });
    }
    if (pathname.endsWith('/fields')) {
      const items = Object.values(columns).map(field_name => ({ field_name, type: 1 }));
      return Response.json({ code: 0, data: { items, has_more: false } });
    }
    if (pathname.endsWith('/records')) {
      if (first) {
        first = false;
        return Response.json({ code: 1254302 });
      }
      return Response.json({ code: 0, data: { record: { record_id: 'mock' } } });
    }
    throw new Error('未知模拟请求');
  };
}
