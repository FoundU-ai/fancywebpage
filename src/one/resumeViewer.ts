import type { ResumeSample } from '../resumes';

// 简历样本预览：纸色遮罩上翻上来的纸卡（与留资卡同一族），pdf.js 把脱敏 PDF 渲染成整列页面。
// pdfjs 按需加载（点开第一枚钉才 import），worker 与 CJK cmap 用 vite 的 ?url / 静态资源。
// 一城最多两份样本：头部两枚页签切换，单样本的城市页签整组退场。

const PAPER_RES = 'pdfjs'; // public/pdfjs/（cmaps 与 standard_fonts，从 pdfjs-dist 拷出）

export class ResumeViewer {
  private root: HTMLElement;
  private titleEl: HTMLElement;
  private scoreEl: HTMLElement;
  private tabsEl: HTMLElement;
  private pagesEl: HTMLElement;
  private tabs: HTMLButtonElement[] = [];
  private city = '';
  private resumes: ResumeSample[] = [];
  private cur = 0;
  private token = 0; // 每次打开/切换都换号：慢加载的旧文档不许往新弹层里贴页
  private pdfjs: typeof import('pdfjs-dist') | null = null;
  private timer = 0;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'resume';
    this.root.setAttribute('aria-hidden', 'true');
    this.root.innerHTML = `
      <div class="veil"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="简历样本预览">
        <header>
          <div class="hcopy">
            <p class="tt"><span class="city"></span><b class="score en it"></b></p>
            <p class="note">候选人简历 · 已脱敏示例（姓名 / 联系方式 / 证件照已移除）</p>
          </div>
          <nav class="tabs" hidden></nav>
          <button type="button" class="x" aria-label="关闭简历预览">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
        </header>
        <div class="pages"></div>
      </div>`;
    document.body.appendChild(this.root);
    // 常驻节点挡全屏（veil 是 inset:0）：不开的时候必须 display:none，否则整页的点击全被它吃掉
    this.root.hidden = true;
    this.titleEl = this.root.querySelector('.city')!;
    this.scoreEl = this.root.querySelector('.score')!;
    this.tabsEl = this.root.querySelector('.tabs')!;
    this.pagesEl = this.root.querySelector('.pages')!;
    this.root.querySelector('.veil')!.addEventListener('click', () => this.close());
    this.root.querySelector('.x')!.addEventListener('click', () => this.close());
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.close(); });
  }

  get isOpen() { return this.root.classList.contains('on'); }

  open(city: string, resumes: ResumeSample[], idx: number) {
    this.city = city;
    this.resumes = resumes;
    this.titleEl.textContent = city;
    clearTimeout(this.timer);
    this.tabsEl.hidden = resumes.length < 2;
    this.tabs = resumes.map((r, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `样本 ${String(i + 1).padStart(2, '0')}`;
      b.addEventListener('click', () => this.select(i));
      this.tabsEl.appendChild(b);
      return b;
    });
    this.root.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => this.root.classList.add('on')));
    this.root.setAttribute('aria-hidden', 'false');
    this.select(idx);
  }

  close() {
    this.token++;
    this.root.classList.remove('on');
    this.root.setAttribute('aria-hidden', 'true');
    // 翻下动画（.48s）播完再 display:none，和留资卡同一节拍
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.root.hidden = true; }, 480);
    this.tabs.forEach((b) => b.remove());
    this.tabs = [];
  }

  private select(i: number) {
    this.cur = i;
    this.tabs.forEach((b, j) => b.classList.toggle('on', j === i));
    this.scoreEl.textContent = `${Math.round(this.resumes[i].score)} 分`;
    void this.load();
  }

  private async load() {
    const r = this.resumes[this.cur];
    const token = ++this.token;
    this.pagesEl.innerHTML = '';
    const hint = document.createElement('p');
    hint.className = 'load';
    hint.textContent = '正在打开样本…';
    this.pagesEl.appendChild(hint);

    try {
      this.pdfjs ??= await import('pdfjs-dist');
      const pdfjs = this.pdfjs;
      pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      const task = pdfjs.getDocument({
        url: `${import.meta.env.BASE_URL}data/top2/${r.id}.pdf`,
        cMapUrl: `${import.meta.env.BASE_URL}${PAPER_RES}/cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${import.meta.env.BASE_URL}${PAPER_RES}/standard_fonts/`,
      });
      const pdf = await task.promise;
      if (token !== this.token) { void task.destroy(); return; }

      const dpr = Math.min(2, devicePixelRatio || 1);
      const cssW = Math.max(280, this.pagesEl.clientWidth);
      hint.remove();
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        if (token !== this.token) { void task.destroy(); return; }
        const vp = page.getViewport({ scale: (cssW / page.getViewport({ scale: 1 }).width) * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        canvas.className = 'page';
        this.pagesEl.appendChild(canvas);
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        page.cleanup();
      }
      void task.destroy();
    } catch (err) {
      console.error('resume load failed', err);
      if (token !== this.token) return;
      this.pagesEl.innerHTML = '<p class="load err">样本加载失败，稍后再试试。</p>';
    }
  }
}
