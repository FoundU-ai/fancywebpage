import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { createWriter, FeishuError } from './feishu.mjs';
import { toFields } from './fields.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = 16_000;
const budget = 25_000;

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function validTicket(value, secret, now) {
  if (typeof value !== 'string' || value.length > 160) return false;
  const parts = value.split('.');
  if (parts.length !== 3 || !/^\d+$/.test(parts[0]) || !uuid.test(parts[1])) return false;
  const age = now - Number(parts[0]);
  if (age < 0 || age >= 2 * 60 * 60_000) return false;
  const expected = Buffer.from(sign(parts[0] + '.' + parts[1], secret));
  const actual = Buffer.from(parts[2]);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function send(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function fail(res, status, code, message, headers) {
  send(res, status, { ok: false, code, message }, headers);
}

async function readBody(req) {
  if (Number(req.headers['content-length']) > maxBytes) return null;
  const chunks = [];
  let size = 0;
  // 提前退出时保留连接直至 413 响应发出。
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function clientIP(req, trustedProxy) {
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  const forwarded = req.headers['x-real-ip'];
  return trustedProxy && remote === trustedProxy && isIP(forwarded) ? forwarded : remote;
}

// 进行中的请求也占用名额。失败立即释放，成功从确认时起计时。
function createLimiter(now) {
  const buckets = new Map();
  let nextCleanup = 0;
  return function reserve(ip) {
    const time = now();
    if (time >= nextCleanup) {
      for (const [key, entries] of buckets) {
        for (const entry of entries) if (entry.until <= time) entries.delete(entry);
        if (!entries.size) buckets.delete(key);
      }
      nextCleanup = time + 60_000;
    }
    const entries = buckets.get(ip) ?? new Set();
    if (!entries.size && buckets.size >= 10_000) return { retry: 60 };
    for (const entry of entries) if (entry.until <= time) entries.delete(entry);
    if (entries.size >= 3) {
      const first = Math.min(...Array.from(entries, entry => entry.until));
      return { retry: Math.ceil((first - time) / 1000) };
    }
    const slot = { until: time + budget };
    entries.add(slot);
    buckets.set(ip, entries);
    return {
      finish(success) {
        if (success) slot.until = now() + 60_000;
        else entries.delete(slot);
        if (!entries.size) buckets.delete(ip);
      },
    };
  };
}

const routes = new Map([['/api/health', 'GET'], ['/api/lead-form', 'GET'], ['/api/leads', 'POST']]);
const messages = {
  field_configuration: '收件表格暂时不可用，请稍后再试。',
  upstream_rejected: '提交失败，请稍后重试。',
  unconfirmed: '未能确认提交结果，请保留页面，稍后重试。',
  unavailable: '提交服务暂不可用，请稍后重试。',
};

export function createLeadServer(config, { fetchImpl, now = Date.now, log = console.warn } = {}) {
  const write = createWriter(config, { fetchImpl, now });
  const reserve = createLimiter(now);

  async function handle(req, res) {
    const path = req.url.split('?')[0];
    const method = routes.get(path);
    if (!method) return fail(res, 404, 'not_found', '接口不存在。');
    if (req.method !== method) return fail(res, 405, 'method', '请求方式错误。', { Allow: method });
    if (path === '/api/health') return send(res, 200, { ok: true });
    if (path === '/api/lead-form') {
      const payload = now() + '.' + randomUUID();
      return send(res, 200, { formToken: payload + '.' + sign(payload, config.signingSecret) });
    }

    const start = now();
    const deadline = AbortSignal.timeout(budget);
    if (req.headers.origin !== config.origin) return fail(res, 403, 'origin', '请通过官网提交。');
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fail(res, 415, 'content_type', '请通过官网表单提交。');
    }
    const body = await readBody(req);
    if (body === null) return fail(res, 413, 'too_large', '提交内容过长。', { Connection: 'close' });
    let raw;
    try { raw = JSON.parse(body); } catch { return fail(res, 400, 'json', '请求格式错误。'); }
    if (typeof raw?.requestId !== 'string' || !uuid.test(raw.requestId)) {
      return fail(res, 400, 'request_id', '请刷新页面后重新提交。');
    }
    if (!validTicket(raw.formToken, config.signingSecret, now())) {
      return fail(res, 400, 'expired', '页面信息已失效，请再次提交。');
    }
    const fields = toFields(raw);
    if (!fields) return fail(res, 400, 'validation', '请检查必填项、选项和内容长度。');
    const slot = reserve(clientIP(req, config.trustedProxy));
    if (slot.retry) return fail(res, 429, 'rate_limited', '提交太频繁，请稍后再试。', { 'Retry-After': slot.retry });

    let success = false;
    try {
      await write(fields, raw.requestId, deadline);
      success = true;
      send(res, 200, { ok: true, submissionId: raw.requestId });
    } catch (error) {
      const { stage, status, code, upstreamCode } = error instanceof FeishuError
        ? error : { stage: 'internal', status: 503, code: 'unavailable' };
      log({ requestId: raw.requestId, stage, code, status, upstreamCode, elapsedMs: now() - start });
      fail(res, status, code, messages[code]);
    } finally {
      slot.finish(success);
    }
  }

  return createServer({ requestTimeout: budget, headersTimeout: 10_000, connectionsCheckingInterval: 1000 }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) fail(res, 503, 'unavailable', messages.unavailable);
    });
  });
}
