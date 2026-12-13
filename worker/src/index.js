// FoundU 留资中转：站内自绘表单 → 本函数 → 飞书多维表格「企业需求」表。
// 设计：无状态、凭证只放环境变量（FEISHU_APP_ID / FEISHU_APP_SECRET，用 wrangler secret put）；
// tenant_access_token 进程内缓存到过期前 5 分钟；每 IP 简单限频防灌水（隔离实例粒度，够用）。
// 字段标准以飞书表单现版为准：想找什么样的人 / 企业名称 / 城市 / 企业规模 / 微信联系方式 /
// 联系人姓名（以上必填），联系人职称 / 想找的人才 · 补充说明（选填）。
// 「高潜年轻人（具体描述）」选项自带待填写者补充：talentDesc 由本函数拼接进选项值（与表单行为一致）。

const FIELD_KEYS = {
  talent: '想找什么样的人',
  company: '企业名称',
  city: '城市',
  scale: '企业规模',
  wechat: '微信联系方式',
  name: '联系人姓名',
  title: '联系人职称',
  note: '想找的人才 · 补充说明',
};
const REQUIRED = ['talent', 'company', 'city', 'scale', 'wechat', 'name'];
const LIMITS = { talent: 20, talentDesc: 80, company: 60, city: 30, scale: 20, wechat: 40, name: 20, title: 30, note: 300 };
const RATE = { windowMs: 60_000, max: 3 };

let tokenCache = null; // { token, expiresAt }

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

async function getToken(env) {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.token;
  const res = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET }),
  });
  const data = await res.json();
  if (data.code !== 0) throw new Error(`token: ${data.code} ${data.msg}`);
  tokenCache = { token: data.tenant_access_token, expiresAt: Date.now() + (data.expire - 300) * 1000 };
  return tokenCache.token;
}

function clean(raw) {
  const out = {};
  for (const [k, max] of Object.entries(LIMITS)) {
    const v = typeof raw[k] === 'string' ? raw[k].trim() : '';
    if (v) out[k] = v.slice(0, max);
  }
  return out;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors });

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const now = Date.now();
    globalThis.__rate ||= new Map();
    const hits = (globalThis.__rate.get(ip) || []).filter((t) => now - t < RATE.windowMs);
    if (hits.length >= RATE.max) {
      return new Response(JSON.stringify({ ok: false, error: '提交太频繁，请稍后再试' }), { status: 429, headers: cors });
    }

    let body;
    try { body = await request.json(); } catch { return new Response(JSON.stringify({ ok: false, error: '请求格式错误' }), { status: 400, headers: cors }); }
    const data = clean(body);
    const missing = REQUIRED.filter((k) => !data[k]);
    if (missing.length) {
      return new Response(JSON.stringify({ ok: false, error: '请填完带 * 的必填项' }), { status: 400, headers: cors });
    }

    try {
      const token = await getToken(env);
      if (data.talent === '高潜年轻人（具体描述）' && data.talentDesc) data.talent += data.talentDesc;
      const fields = {};
      for (const [k, fieldName] of Object.entries(FIELD_KEYS)) if (data[k]) fields[fieldName] = data[k];
      const res = await fetch(
        `https://open.feishu.cn/open-apis/bitable/v1/apps/${env.FEISHU_BASE_TOKEN}/tables/${env.FEISHU_TABLE_ID}/records`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ fields }),
        },
      );
      const result = await res.json();
      if (result.code !== 0) throw new Error(`feishu: ${result.code} ${result.msg}`);
      hits.push(now);
      globalThis.__rate.set(ip, hits);
      return new Response(JSON.stringify({ ok: true }), { headers: cors });
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, error: '提交失败，请稍后再试' }), { status: 502, headers: cors });
    }
  },
};
