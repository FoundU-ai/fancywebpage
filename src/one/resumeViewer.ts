import type { ResumeSample } from '../resumes';

// 简历样本预览：纸色遮罩上翻上来的纸卡（与留资卡同一族）。
// 数据是 scripts/extract-resumes.mjs 从脱敏 PDF 预抽取的结构化 JSON（public/data/top2/<id>.json），
// 进弹层只拉 ~8KB 文本、原生排版即开即显；3 份位图扫描件没有文本层，退回预渲染的 <id>.webp 整页图。
// 一城最多两份样本：头部两枚页签切换，单样本的城市页签整组退场。

interface ResumeBlock {
  t: 'entry' | 'list' | 'para';
  title?: string;          // entry：公司 · 职位 · 日期
  items?: string[];        // list
  label?: string;          // para：粗体主题词（可空，text 为空时是独立小标题）
  text?: string;
}
interface ResumeSection { title: string; sub?: string; blocks: ResumeBlock[] }
interface ResumeDoc { id: number; lang: string; meta: [string, string][]; sections: ResumeSection[] }

// 技能/能力类章节：短词段落排成纸片标签而不是一坨文字
const TAG_SECTION_RE = /(技能|能力|特长|擅长|工具|skills)/i;
const NUM_ITEM_RE = /^\d{1,2}[、.）)]/;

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

  // 打开立即生效，.on 要等两帧才能启动过渡。
  get isOpen() { return this.root.getAttribute('aria-hidden') === 'false'; }

  open(city: string, resumes: ResumeSample[], idx: number) {
    if (this.isOpen) return;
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
    this.root.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.isOpen) this.root.classList.add('on');
    }));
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

    let doc: ResumeDoc | null = null;
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}data/top2/${r.id}.json`);
      if (res.ok) doc = await res.json();
    } catch { /* 走图片兜底 */ }
    if (token !== this.token) return;
    hint.remove();

    if (doc?.sections?.length || doc?.meta?.length) this.renderDoc(doc);
    else this.renderImage(r.id, token);
  }

  // ---------- 结构化简历 → 原生排版 ----------
  private renderDoc(doc: ResumeDoc) {
    const el = document.createElement('article');
    el.className = 'doc';
    el.dataset.lang = doc.lang;

    if (doc.meta.length) {
      const meta = document.createElement('p');
      meta.className = 'meta';
      const kvs = doc.meta.filter(([k]) => k);
      const plains = doc.meta.filter(([k]) => !k).map(([, v]) => v);
      for (const [k, v] of kvs) {
        const span = document.createElement('span');
        span.className = 'kv';
        const key = document.createElement('i');
        key.textContent = k;
        span.appendChild(key);
        span.appendChild(document.createTextNode(v));
        meta.appendChild(span);
      }
      if (plains.length) {
        const span = document.createElement('span');
        span.className = 'plain';
        span.textContent = plains.join('　');
        meta.appendChild(span);
      }
      el.appendChild(meta);
    }

    for (const sec of doc.sections) {
      const node = document.createElement('section');
      node.className = 'sec';
      const h = document.createElement('h4');
      const tt = document.createElement('span');
      tt.textContent = sec.title;
      h.appendChild(tt);
      const rule = document.createElement('i'); // 标题右侧的细线，占满余宽
      h.appendChild(rule);
      node.appendChild(h);
      if (sec.sub) {
        const sub = document.createElement('p');
        sub.className = 'sub';
        sub.textContent = sec.sub;
        node.appendChild(sub);
      }
      for (const b of sec.blocks) node.appendChild(renderBlock(b, TAG_SECTION_RE.test(sec.title)));
      el.appendChild(node);
    }
    this.pagesEl.appendChild(el);
  }

  // 位图扫描件：没有文本层，退回预渲染的整页图
  private renderImage(id: number, token: number) {
    const img = document.createElement('img');
    img.className = 'pageimg';
    img.alt = '简历样本（扫描件）';
    img.src = `${import.meta.env.BASE_URL}data/top2/${id}.webp`;
    this.pagesEl.appendChild(img);
    img.addEventListener('error', () => {
      if (token !== this.token) return;
      img.remove();
      const err = document.createElement('p');
      err.className = 'load err';
      err.textContent = '样本加载失败，稍后再试试。';
      this.pagesEl.appendChild(err);
    });
  }
}

// ---------- 单个内容块 ----------
function renderBlock(b: ResumeBlock, inTagSection: boolean): HTMLElement {
  if (b.t === 'entry') {
    const p = document.createElement('p');
    p.className = 'entry';
    const [title, date] = splitEntryDate(b.title ?? '');
    const et = document.createElement('span');
    et.className = 'et';
    et.textContent = title;
    p.appendChild(et);
    if (date) {
      const ed = document.createElement('span');
      ed.className = 'ed en it';
      ed.textContent = date;
      p.appendChild(ed);
    }
    return p;
  }

  if (b.t === 'list') {
    const ul = document.createElement('ul');
    ul.className = 'list';
    for (const item of b.items ?? []) {
      const li = document.createElement('li');
      if (NUM_ITEM_RE.test(item)) li.classList.add('has-num'); // 自己带编号的要点不画短横
      li.textContent = item;
      ul.appendChild(li);
    }
    return ul;
  }

  const p = document.createElement('p');
  p.className = 'para';
  const text = b.text ?? '';
  if (b.label && !text) {
    p.className = 'para head'; // 独立小标题
    p.textContent = b.label;
    return p;
  }
  if (b.label) {
    const strong = document.createElement('b');
    strong.textContent = b.label;
    p.appendChild(strong);
  }
  // 技能类章节里的短词段落拆成纸片标签
  if (!b.label && inTagSection) {
    const tokens = text.split(/\s+/).filter((t) => t.length >= 2 && t.length <= 14);
    if (tokens.length >= 4 && tokens.length >= text.length / 10) {
      p.className = 'tags';
      for (const t of tokens) {
        const tag = document.createElement('i');
        tag.textContent = t;
        p.appendChild(tag);
      }
      return p;
    }
  }
  p.appendChild(document.createTextNode(text));
  return p;
}

// 条目标题尾部的日期摘出来靠右排（「美团 大众点评作者增长策略运营 2025.09-2026.07」）
function splitEntryDate(title: string): [string, string] {
  const tokens = title.trim().split(/\s+/);
  const parts: string[] = [];
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    if (!/^[\d.．/年月\-–—至今presentSince]+$/.test(last) || !/(\d{4}|至今|present)/i.test(last)) break;
    parts.unshift(tokens.pop()!);
    if (parts.length >= 4) break;
  }
  return [tokens.join(' '), parts.join(' ')];
}
