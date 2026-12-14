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

  // Safari 收键盘时 visualViewport.height 会延迟恢复。遮罩和抽屉始终贴底，
  // 只给表单内部增加键盘挡住的滚动空间，避免收起时短暂露出城市面板。
  function fitForm() {
    cancelAnimationFrame(viewportFrame);
    viewportFrame = requestAnimationFrame(() => {
      const field = document.activeElement;
      const editing = field && form.contains(field) && field.matches('input[type="text"], textarea');
      // Safari 可能同时向上平移页面，给卡头留出位置，底边仍固定在布局视口。
      root.style.paddingTop = editing && viewport ? `${viewport.offsetTop}px` : '';
      if (!editing) {
        form.style.removeProperty('--keyboard-inset');
        return;
      }
      const area = form.getBoundingClientRect();
      const bottom = viewport
        ? Math.min(area.bottom, root.getBoundingClientRect().top + viewport.offsetTop + viewport.height)
        : area.bottom;
      form.style.setProperty('--keyboard-inset', `${area.bottom - bottom}px`);
      const box = field.getBoundingClientRect();
      if (box.bottom > bottom) form.scrollTop += box.bottom - bottom + 12;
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
  form.addEventListener('focusout', fitForm);
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !trigger) return;
    e.stopImmediatePropagation(); // 只关留资卡，保留背后的城市面板
    close();
  });
  return sheet;
}
