import { isIP } from 'node:net';

export function readConfig(env) {
  function required(key, pattern = /^\S+$/) {
    const value = env[key];
    if (!value || !pattern.test(value)) throw new Error(`请检查 ${key}`);
    return value;
  }
  const appId = required('FEISHU_APP_ID', /^cli_[a-zA-Z0-9]+$/);
  const appSecret = required('FEISHU_APP_SECRET');
  const base = required('FEISHU_BASE_TOKEN', /^[a-zA-Z0-9_-]+$/);
  const table = required('FEISHU_TABLE_ID', /^tbl[a-zA-Z0-9]+$/);
  const signingSecret = required('FORM_SIGNING_SECRET', /^\S{32,}$/);
  if (signingSecret === appSecret) throw new Error('FORM_SIGNING_SECRET 必须独立生成');

  const origin = required('PUBLIC_ORIGIN');
  const url = URL.parse(origin);
  if (!url || url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('PUBLIC_ORIGIN 只填写协议、主机和非默认端口，不带末尾斜杠');
  }
  const port = Number(env.PORT ?? 8768);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('请检查 PORT');
  const trustedProxy = env.TRUSTED_PROXY_IP || '';
  if (trustedProxy && !isIP(trustedProxy)) throw new Error('请检查 TRUSTED_PROXY_IP');
  return Object.freeze({
    host: env.HOST || '127.0.0.1', port, trustedProxy, origin, signingSecret,
    appId, appSecret, base, table,
  });
}
