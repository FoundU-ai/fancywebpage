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

// 平台入口只对内部开放：同源登录态（/api/auth/me）成立才显示，C 端不呈现。
void fetch('/api/auth/me', { credentials: 'include' })
  .then((r) => (r.ok ? r.json() : null))
  .then((me: { name?: string; email?: string } | null) => {
    if (!me || !(me.name || me.email)) return;
    const navRight = document.getElementById('navRight');
    if (navRight) navRight.hidden = false;
  })
  .catch(() => {});

// 平台入口下拉：点开/点外面关，Esc 关。
const entryBtn = document.getElementById('entryBtn');
const entryMenu = document.getElementById('entryMenu');
const entryWrap = document.getElementById('entry');
if (entryBtn && entryMenu) {
  const setEntry = (open: boolean): void => {
    entryMenu.hidden = !open;
    entryBtn.setAttribute('aria-expanded', String(open));
  };
  entryBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setEntry(entryMenu.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!entryMenu.hidden && !entryWrap?.contains(e.target as Node)) setEntry(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !entryMenu.hidden) setEntry(false);
  });
}
