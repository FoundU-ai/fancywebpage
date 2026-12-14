import { resolveColumns, toFields } from './fields.mjs';

const api = 'https://open.feishu.cn/open-apis';

export class FeishuError extends Error {
  constructor(stage, code, status, upstreamCode) {
    super(code);
    this.stage = stage;
    this.code = code;
    this.status = status;
    if (Number.isInteger(upstreamCode)) this.upstreamCode = upstreamCode;
  }
}

// 每个实例只服务一个由环境变量指定的目标，令牌和列缓存不会跨应用或表复用。
export function createWriter(config, { fetchImpl = fetch, now = Date.now } = {}) {
  const { appId, appSecret, base, table } = config;
  const path = '/bitable/v1/apps/' + encodeURIComponent(base) + '/tables/' + encodeURIComponent(table);
  let tokenCache, tokenPending, schemaCache, schemaPending;

  async function call(stage, endpoint, deadline, token, body) {
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(8000)]);
    let response, result;
    try {
      signal.throwIfAborted();
      response = await fetchImpl(api + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: body && JSON.stringify(body),
        signal, redirect: 'error',
      });
      result = await response.json();
    } catch {
      // 请求可能已经落表。不得自动重放，也不透传 URL、错误原文或响应体。
      throw new FeishuError(stage, 'unconfirmed', signal.aborted ? 504 : 502);
    }
    if (!response.ok || result?.code !== 0) {
      if (response.status === 401 || [99991663, 99991668].includes(result?.code)) tokenCache = null;
      if (stage === 'record') schemaCache = null;
      throw new FeishuError(stage, 'upstream_rejected', 502, result?.code);
    }
    return result;
  }

  async function getToken(deadline) {
    if (tokenCache?.until > now()) return tokenCache.value;
    if (!tokenPending) {
      tokenPending = call('auth', '/auth/v3/tenant_access_token/internal', deadline, null, {
        app_id: appId, app_secret: appSecret,
      }).then(({ tenant_access_token: value, expire }) => {
        if (typeof value !== 'string' || !value.trim() || !Number.isFinite(expire) || expire <= 0) {
          throw new FeishuError('auth', 'upstream_rejected', 502);
        }
        tokenCache = { value, until: now() + (expire - 300) * 1000 };
        return value;
      }).finally(() => { tokenPending = null; });
    }
    return tokenPending;
  }

  async function checkSchema(token, deadline) {
    const params = new URLSearchParams({ page_size: '100' });
    const items = [];
    for (let page = 0; page < 10; page++) {
      const { data } = await call('fields', path + '/fields?' + params, deadline, token);
      if (!Array.isArray(data?.items)) break;
      items.push(...data.items);
      if (!data.has_more) {
        const mapping = resolveColumns(items);
        if (!mapping) break;
        schemaCache = { mapping, until: now() + 60_000 };
        return mapping;
      }
      if (!data.page_token) break;
      params.set('page_token', data.page_token);
    }
    schemaCache = null;
    throw new FeishuError('fields', 'field_configuration', 503);
  }

  async function getColumns(token, deadline) {
    if (schemaCache?.until > now()) return schemaCache.mapping;
    schemaPending ??= checkSchema(token, deadline).finally(() => { schemaPending = null; });
    return schemaPending;
  }

  return async function write(lead, requestId, deadline) {
    const token = await getToken(deadline);
    const mapping = await getColumns(token, deadline);
    const fields = toFields(lead, mapping);
    const result = await call('record', path + '/records?client_token=' + encodeURIComponent(requestId),
      deadline, token, { fields });
    const recordId = result.data?.record?.record_id;
    if (typeof recordId !== 'string' || !recordId.trim()) {
      throw new FeishuError('record', 'unconfirmed', 502);
    }
  };
}
