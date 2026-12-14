import { bindLeadForm } from './leads';

// 两个入口共用同一份草稿和提交逻辑。静态页也能独立使用，不依赖 WebGL、地图或滚动控制器。
export function mountPartner(reduced: boolean) {
  const root = document.getElementById('partner')!;
  const form = document.getElementById('partnerForm') as HTMLFormElement;
  const closeBtn = document.getElementById('partnerClose')!;
  const prepare = bindLeadForm(
    form, document.getElementById('partnerSubmit') as HTMLButtonElement,
    document.getElementById('partnerErr')!, document.getElementById('partnerDone')!,
  );
  const viewport = window.visualViewport;
  let trigger: HTMLElement | null = null;
  let timer = 0;
  let viewportFrame = 0;

  // 有的浏览器弹键盘只改变 visualViewport。只移动、缩短表单，滚动限制在卡片内部。
  function fitForm() {
    cancelAnimationFrame(viewportFrame);
    viewportFrame = requestAnimationFrame(() => {
      if (viewport) {
        root.style.top = `${viewport.offsetTop}px`;
        root.style.height = `${viewport.height}px`;
      }
      const field = document.activeElement;
      if (!field || !form.contains(field)) return;
      const box = field.getBoundingClientRect();
      const area = form.getBoundingClientRect();
      if (box.bottom > area.bottom) form.scrollTop += box.bottom - area.bottom + 12;
      else if (box.top < area.top) form.scrollTop -= area.top - box.top + 12;
    });
  }

  function show(source: HTMLElement, city?: string) {
    if (trigger) return;
    prepare(city);
    trigger = source;
    clearTimeout(timer);
    root.hidden = false;
    document.body.classList.add('partner-open');
    sheet.onPause?.();
    viewport?.addEventListener('resize', fitForm);
    viewport?.addEventListener('scroll', fitForm);
    fitForm();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (trigger) root.classList.add('on');
    }));
    closeBtn.focus({ preventScroll: true });
  }

  function close() {
    if (!trigger) return;
    viewport?.removeEventListener('resize', fitForm);
    viewport?.removeEventListener('scroll', fitForm);
    cancelAnimationFrame(viewportFrame);
    root.classList.remove('on');
    trigger.focus({ preventScroll: true });
    trigger = null;
    timer = window.setTimeout(() => {
      root.hidden = true;
      document.body.classList.remove('partner-open');
      sheet.onResume?.();
    }, reduced ? 0 : 480);
  }

  const sheet = {
    sel: '#partnerForm', open: () => !!trigger, close,
    onPause: undefined as (() => void) | undefined,
    onResume: undefined as (() => void) | undefined,
  };
  const brandBtn = document.getElementById('partnerBtn')!;
  const cityBtn = document.getElementById('panelPartner')!;
  brandBtn.addEventListener('click', () => show(brandBtn));
  cityBtn.addEventListener('click', () => show(cityBtn, document.querySelector('#panel .panel-head .cn')?.textContent?.trim()));
  closeBtn.addEventListener('click', close);
  root.querySelector('.veil')!.addEventListener('click', close);
  form.addEventListener('focusin', fitForm);
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !trigger) return;
    e.stopImmediatePropagation(); // 只关留资卡，保留背后的城市面板
    close();
  });
  return sheet;
}
