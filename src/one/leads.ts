const keys = ['talent', 'talentDesc', 'company', 'city', 'scale', 'wechat', 'name', 'title', 'note'];
const detailed = '高潜年轻人（具体描述）';
const unconfirmed = '未能确认提交结果，请保留页面，稍后重试。';
const unavailable = '提交服务暂不可用，请稍后重试。';

export function leadValues(data: FormData) {
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = data.get(key);
    if (typeof value === 'string' && value.trim()) values[key] = value.trim();
  }
  if (values.talent !== detailed) delete values.talentDesc;
  return values;
}

// 只在本页内记住上次有效内容和编号。票据每次重取，不参与去重。
export function createSubmission() {
  let last = '';
  let requestId = '';
  return async (values: Record<string, string>): Promise<string | null> => {
    const fingerprint = JSON.stringify(values);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    let sent = false;
    try {
      if (last !== fingerprint) {
        requestId = crypto.randomUUID();
        last = fingerprint;
      }
      const options: RequestInit = { cache: 'no-store', signal: controller.signal, redirect: 'error' };
      const ticket = await fetch('/api/lead-form', options);
      if (!ticket.ok) return unavailable;
      const token = (await ticket.json())?.formToken;
      if (typeof token !== 'string' || !token.trim()) return unavailable;

      sent = true;
      const res = await fetch('/api/leads', {
        ...options, method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, requestId, formToken: token }),
      });
      const retry = Number(res.headers.get('Retry-After'));
      if (res.status === 429 && Number.isInteger(retry) && retry > 0) return `提交太频繁，请在 ${retry} 秒后重试。`;
      const result = await res.json();
      if (res.ok && result?.ok === true && result.submissionId === requestId) return null;
      if (!res.ok && result?.ok === false && typeof result.message === 'string' && result.message.trim()) {
        return result.message;
      }
      return unconfirmed;
    } catch {
      return sent ? unconfirmed : unavailable;
    } finally {
      clearTimeout(timer);
    }
  };
}

export function bindLeadForm(form: HTMLFormElement, button: HTMLButtonElement, error: HTMLElement, done: HTMLElement) {
  const desc = form.querySelector<HTMLInputElement>('input[name="talentDesc"]')!;
  const city = form.querySelector<HTMLInputElement>('input[name="city"]')!;
  const label = button.querySelector('span')!;
  const submit = createSubmission();
  const values = () => leadValues(new FormData(form));
  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
  };
  form.addEventListener('change', event => {
    const input = event.target as HTMLInputElement;
    if (input.name === 'talent') desc.hidden = input.value !== detailed;
  });
  form.addEventListener('input', event => {
    error.hidden = true;
    (event.target as HTMLElement).classList.remove('invalid');
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || form.hidden) return;
    error.hidden = true;
    let bad: HTMLInputElement | HTMLTextAreaElement | null = null;
    for (const el of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
      const invalid = el.required && (el.type === 'radio' ? el.validity.valueMissing : !el.value.trim());
      el.classList.toggle('invalid', invalid);
      if (invalid && !bad) bad = el;
    }
    if (bad) { bad.focus(); showError('请填完带 * 的必填项'); return; }

    const snapshot = values();
    button.disabled = true;
    label.textContent = '正在提交…';
    try {
      const message = await submit(snapshot);
      // 等待期间可以编辑或从另一座城市再打开，旧回执不能覆盖新需求。
      if (JSON.stringify(snapshot) !== JSON.stringify(values())) return;
      if (message) { showError(message); return; }
      form.hidden = true;
      done.hidden = false;
    } finally {
      button.disabled = false;
      label.textContent = '提交需求';
    }
  });

  return (prefill?: string) => {
    if (!done.hidden) {
      form.reset();
      desc.hidden = true;
      done.hidden = true;
      form.hidden = false;
    }
    if (prefill && prefill !== city.value) {
      city.value = prefill;
      city.classList.remove('invalid');
      error.hidden = true;
    }
  };
}
