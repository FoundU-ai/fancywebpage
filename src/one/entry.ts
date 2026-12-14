import { mountPartner } from './partner';

// 表单与三维场景分开加载。即便浏览器解析不了场景代码，也能阅读正文、提交需求。
async function enhance() {
  if (typeof AbortController === 'undefined' || typeof fetch !== 'function' || !window.crypto?.getRandomValues) return;
  const session = new AbortController();
  try {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const partner = mountPartner(reduced);
    document.getElementById('formHelp')!.hidden = true;
    document.getElementById('partnerBtn')!.hidden = false;
    const { start } = await import('./main');
    // 慢网络下访客可能已开始阅读静态页或填写表单。
    if (scrollY > 0 || partner.open()) return;
    start(partner, reduced, session);
  } catch (error) {
    session.abort();
    document.body.classList.add('no-webgl');
    console.warn('[one] 已切换到静态页', error);
  } finally {
    document.body.classList.remove('starting');
    if (document.body.classList.contains('no-webgl')) document.getElementById('opening')?.remove();
  }
}

void enhance();
