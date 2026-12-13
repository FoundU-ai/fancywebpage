// 一次性脚本：把 public/data/top2/<id>.pdf 的文本层抽出来，解析成结构化 JSON，
// 供 resumeViewer 用原生 HTML 渲染（替代 pdf.js 整页栅格化，进弹层不再等 38MB PDF）。
// 用法：node scripts/extract-resumes.mjs scan          → 扫全部：页数/字数/语言/双栏/隐私复扫
//       node scripts/extract-resumes.mjs write         → 解析并写 public/data/top2/<id>.json
//       node scripts/extract-resumes.mjs preview 837   → 打印单份解析结果人工过目
// PDF 若再走一轮脱敏，重跑 write 即可（输出与 src/resumes.ts 的 RESUMES 表对齐）。
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';

const DIR = new URL('../public/data/top2/', import.meta.url).pathname;
const MODE = process.argv[2] ?? 'scan';
const ONLY = process.argv[3];

// ---------- 章节词表（中文常见 + 英文；前缀匹配用） ----------
const SEC_WORDS = [
  '自我评价', '个人评价', '自我介绍', '个人简介', '个人优势', '专业技能', '技能特长', '核心能力',
  '核心技能', '职业技能', '职业概要', '职业目标', '求职意向', '工作经历', '工作经验', '实习经历',
  '工作履历', '创业经历', '项目经历', '项目经验', '项目实践', '校园经历', '实践经历', '社会实践',
  '教育经历', '教育背景', '学习经历', '培训经历', '资格证书', '技能证书', '荣誉奖项', '获奖情况',
  '获奖经历', '科研成果', '科研项目', '学术成果', '论文著作', '发表论文', '荣誉', '奖项', '专利',
  '论文', '语言能力', '兴趣爱好', '社交账号', '个人信息', '基本信息', '擅长领域', '业务能力',
  '其他经历', '求职期望', '主要工作经历', '主要经历',
  'resume', 'summary', 'profile', 'about', 'education', 'experience', 'work experience',
  'internship', 'internships', 'projects', 'skills', 'awards', 'honors', 'honours',
  'certificates', 'certification', 'publications', 'languages', 'interests', 'activities',
  'contact', 'additional',
];
const SEC_PREFIX_RE = new RegExp(`^(?:${SEC_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i');
const SEC_ANY_RE = new RegExp(`(?:${SEC_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i');
const DOC_TITLE_RE = /^(简\s*历|个\s*人\s*简\s*历|resume|curriculum\s+vitae|cv)$/i;
const BULLET_SYM_RE = /^(?:[•·▪◦●○◆‣⁃∙–—*\-+>]\s*)+/;
// 编号列表：1、 2. (3) —— 但不吃小数（「15.8pp」不是列表）
const BULLET_NUM_RE = /(?<![0-9.])(?:\(\d{1,2}\)|\d{1,2}[、)）]|\d{1,2}\.(?=\s|[一-鿿]))\s*/;
// 日期：2025.09-2026.07 / 2023年6月-至今 / 2020/07 / 2025 - 2025 / Present
const DATE_SPOT_RE = /(?:19|20)\d{2}\s*[.．/年\-–—]\s*(?:\d{1,2}\s*[.．/月]?)?|至今|present|current/i;
// 乱码水印：无空格的字母数字长串（猎聘/BOSS 等平台埋的追踪 token，常带 ~ 结尾）
const WATERMARK_RE = /^[A-Za-z0-9_./+~-]{16,}$/;

const norm = (s) => s.normalize('NFKC'); // 文本层常把常用字映射成康熙部首码位（⾃/⼈/⽉），NFKC 归一
const isWatermark = (s) => s.length >= 16 && /^[A-Za-z0-9_./+~-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s);

// ---------- pdf.js 碎片 → 可视行 ----------
function linesOf(pts) {
  const rows = new Map(); // y → parts[]
  for (const it of pts) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    let key = null;
    for (const k of rows.keys()) if (Math.abs(k - y) <= size * 0.45) { key = k; break; }
    if (key === null) { key = y; rows.set(key, []); }
    rows.get(key).push({ x, size, str: norm(it.str), width: it.width, fid: it.fid });
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0]) // PDF y 向上：行序自上而下 = y 降序
    .map(([, parts]) => {
      parts.sort((a, b) => a.x - b.x);
      let text = '';
      let prevEnd = -1e9;
      let prevChar = '';
      let size = 0;
      const fonts = new Map(); // fid → 累计字符数
      for (const p of parts) {
        const end = prevEnd + (Number.isFinite(p.width) ? p.width : p.str.length * p.size * 0.6);
        const gap = p.x - prevEnd;
        const cjkPrev = /[一-鿿。，、：；！？）》」』]$/.test(prevChar);
        const cjkNext = /^[一-鿿“（「『]/.test(p.str);
        const punctNext = /^[,.:;!?%、。，：；！？）》」』"']/.test(p.str);
        const latinPrev = /[A-Za-z0-9,.:;!?)"']$/.test(prevChar);
        const latinNext = /^[A-Za-z0-9("“']/.test(p.str);
        // 空隙插空格：中文之间几乎不插（大字距排版会把每个字拆成独立 item，词间隔 ~0.5em）；
        // 西文之间空隙超过 ~0.42em 才当词间隔；标点前不插
        const wantSpace = text !== '' && !punctNext && (
          (cjkPrev && cjkNext) ? gap > p.size * 0.55 :
          (latinPrev && latinNext) ? gap > p.size * 0.42 :
          gap > p.size * 0.3);
        if (wantSpace) text += ' ';
        text += p.str;
        prevEnd = end;
        prevChar = p.str.trim().slice(-1) || prevChar;
        size = Math.max(size, p.size);
        fonts.set(p.fid, (fonts.get(p.fid) ?? 0) + p.str.trim().length);
      }
      // 行内首段连续同字体的前缀（行首粗体标签用）
      let label = '', labelFid = parts[0].fid;
      for (const p of parts) {
        if (p.fid === labelFid) label += p.str.trim();
        else break;
      }
      const mainFid = [...fonts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { text: text.replace(/\s{2,}/g, ' ').trim(), size, x: parts[0].x, fid: mainFid, firstFid: parts[0].fid, label };
    })
    .filter((l) => l.text);
}

// 双栏检测：条目起点 x 呈两簇且中间有明显空档 → 先左栏后右栏
function splitColumns(pts) {
  const xs = pts.map((p) => Math.round(p.x / 10) * 10);
  const hist = new Map();
  for (const x of xs) hist.set(x, (hist.get(x) ?? 0) + 1);
  const keys = [...hist.keys()].sort((a, b) => a - b);
  let best = -1;
  for (let i = 1; i < keys.length; i++) if (keys[i] - keys[i - 1] >= 110) best = Math.max(best, keys[i]);
  if (best < 0) return [pts];
  const left = pts.filter((p) => p.x < best - 40);
  const right = pts.filter((p) => p.x >= best - 40);
  if (left.length < 4 || right.length < 4) return [pts];
  return [left, right];
}

async function pageTexts(doc) {
  // 先收齐所有页的 item，做字体统计：某字体若七成以上字符都是水印串 → 整个字体判为水印
  const pagesPts = [];
  let twoCol = false;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    pagesPts.push(items.filter((it) => it.str?.trim()).map((it) => ({
      x: it.transform[4], y: it.transform[5],
      size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10,
      str: it.str, width: it.width, fid: it.fontName,
      transform: it.transform, height: it.height,
    })));
  }
  const fontChars = new Map(); // fid → [总字符, 水印字符]
  for (const pts of pagesPts) {
    for (const p of pts) {
      const [tot, wm] = fontChars.get(p.fid) ?? [0, 0];
      fontChars.set(p.fid, [tot + p.str.trim().length, wm + (isWatermark(norm(p.str).trim()) ? p.str.trim().length : 0)]);
    }
  }
  const wmFonts = new Set([...fontChars.entries()]
    .filter(([, [tot, wm]]) => tot > 30 && wm / tot > 0.7).map(([fid]) => fid));

  const lines = [];
  for (const pts of pagesPts) {
    const clean = pts.filter((p) => !wmFonts.has(p.fid));
    const cols = splitColumns(clean);
    if (cols.length > 1) twoCol = true;
    for (const col of cols) lines.push(...linesOf(col));
  }
  return { lines, twoCol };
}

// ---------- 行 → 结构化章节 ----------
function isHeaderLine(l, bodySize) {
  const bare = l.text
    .replace(/^[\s#▪●•·—\-|｜]*/, '')
    .replace(/^\d{1,3}[\s.、．·-]+/, '') // 「01 个人优势」这类带序号的章节头
    .replace(/[\s:：|·.\-—]+$/g, '')
    .trim();
  if (!bare || bare.length > 24 || DOC_TITLE_RE.test(bare) || /\d/.test(bare)) return null;
  if (/[。，；、"”…！？,;]/.test(bare)) return null;
  // 大字距排版下标题可能仍残留空格（「教 育 背 景」），去空格后再匹配词表
  const tight = bare.replace(/\s+/g, '');
  // 「CURRICULUM VITAE · 简历」这类大标题（去空格后只剩「简历」两个字）
  if (tight.replace(/[A-Za-z\s·|｜.\-]/g, '') === '简历' && tight.length <= 26) return null;
  const hit = tight.match(SEC_ANY_RE);
  if (!hit) {
    // 词表外：字号明显大的短行也当标题（自创章节名）
    return tight.length <= 12 && l.size >= bodySize * 1.24 ? tight : null;
  }
  const word = hit[0];
  const before = tight.slice(0, hit.index), after = tight.slice(hit.index + word.length);
  // 中英双语章节头「概 要 P R O F I L E」：短中文前缀 + 拉丁词表尾 → 取中文为标题
  if (before && before.length <= 4 && /[一-鿿]/.test(before) && /^[A-Za-z\s.·-]*$/.test(after)) return { title: before, sub: '' };
  if (/[一-鿿]/.test(before) && before.length >= 2 && !SEC_PREFIX_RE.test(tight)) return null; // 词在句中
  if (after && !/^[｜|/:：·.\-—a-zA-Z0-9]+$/.test(after) && after.length > 14) return { title: word, sub: after.trim() };
  return { title: after && after.length <= 14 && SEC_PREFIX_RE.test(tight) ? tight : word, sub: '' };
}

function parseResume(allLines) {
  const lines = allLines.filter((l) => {
    const t = l.text;
    if (isWatermark(t)) return false;
    if (/^[~–—\-\s]+$/.test(t)) return false;           // 装饰波浪线 / 分隔线
    if (/^[\s(（[【]*[—–\-]?\s*\d{1,2}\s*[—–\-\s)）\]】]*$/.test(t)) return false; // 页码「- 1 —」
    if (DOC_TITLE_RE.test(t.replace(/\s+/g, ''))) return false;
    return true;
  });
  // 反复出现的长串（每页一枚的水印）也滤掉
  const seen = new Map();
  for (const l of lines) if (l.text.length >= 18 && !/[一-鿿]/.test(l.text)) seen.set(l.text, (seen.get(l.text) ?? 0) + 1);
  const kept = lines.filter((l) => (seen.get(l.text) ?? 0) < 2);
  if (!kept.length) return null;

  const sizes = kept.map((l) => Math.round(l.size * 2) / 2);
  const cnt = new Map();
  for (const s of sizes) cnt.set(s, (cnt.get(s) ?? 0) + 1);
  const bodySize = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];

  // ---------- 第一遍：切章节 ----------
  const meta = [];
  const sections = [];
  const headerFids = [];
  let cur = null;
  for (const l of kept) {
    const h = isHeaderLine(l, bodySize);
    if (h) {
      headerFids.push(l.fid);
      cur = { title: h.title, sub: h.sub, blocks: [] };
      sections.push(cur);
      continue;
    }
    if (!cur) { meta.push(l); continue; }
    cur.blocks.push(l);
  }
  // 粗体字体 id = 章节头行用的字体（前提：与正文字体不同，等字重简历没有粗体信号）
  const bodyFid = (() => {
    const m = new Map();
    for (const l of kept) m.set(l.fid, (m.get(l.fid) ?? 0) + l.text.replace(/\s/g, '').length);
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  })();
  const boldFid = (() => {
    const m = new Map();
    for (const f of headerFids) m.set(f, (m.get(f) ?? 0) + 1);
    const top = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return top && top !== bodyFid ? top : null;
  })();
  if (MODE === 'preview') console.log(`[debug] bodyFid=${bodyFid} boldFid=${boldFid} headerFids=${headerFids.join(',')}`);

  // ---------- 第二遍：章节内归组 ----------
  const out = [];
  for (const s of sections) {
    const blocks = [];
    const entryFids = new Set(); // 条目标题行的字体多半也是强调字体（粗体/中黑变体）
    let lead = [];
    const flushLead = (asEntry) => {
      if (!lead.length) return;
      const text = lead.map((x) => x.text).join(' · ').replace(/\s{2,}/g, ' ').trim();
      if (text) blocks.push(asEntry ? { t: 'entry', title: text } : { t: 'para', text });
      if (asEntry) for (const x of lead) if (x.fid && x.fid !== bodyFid) entryFids.add(x.fid);
      lead = [];
    };
    for (let i = 0; i < s.blocks.length; i++) {
      const l = s.blocks[i];
      const next = s.blocks[i + 1];
      if (BULLET_SYM_RE.test(l.text) || BULLET_NUM_RE.test(l.text)) {
        flushLead(true); // bullet 前的 lead 就是条目标题
        const sym = BULLET_SYM_RE.test(l.text);
        const items = [l.text.replace(BULLET_SYM_RE, '').replace(BULLET_NUM_RE, (m) => (sym ? '' : m)).trim()];
        while (s.blocks[i + 1] && (BULLET_SYM_RE.test(s.blocks[i + 1].text) || BULLET_NUM_RE.test(s.blocks[i + 1].text))) {
          const nl = s.blocks[++i].text;
          const nsym = BULLET_SYM_RE.test(nl);
          items.push(nl.replace(BULLET_SYM_RE, '').replace(BULLET_NUM_RE, (m) => (nsym ? '' : m)).trim());
        }
        blocks.push({ t: 'list', items });
        continue;
      }
      const nextIsBullet = next && (BULLET_SYM_RE.test(next.text) || BULLET_NUM_RE.test(next.text));
      const shortish = l.text.length <= 64;
      if (shortish && (DATE_SPOT_RE.test(l.text) || nextIsBullet)) { lead.push(l); continue; }
      flushLead(lead.length > 0 && lead.some((x) => DATE_SPOT_RE.test(x.text)));
      // 行首强调字体（粗体章节头字体 / 条目标题字体）开头 = 新要点段
      const prev = blocks[blocks.length - 1];
      const headTight = l.text.replace(/\s+/g, '');
      const prevIsHead = prev?.t === 'para' && prev.label && !prev.text; // 刚 push 的独立小标题
      const endsSentence = /[。！？；:：!?;]$/.test(prev?.text ?? '');
      // 上行收在句号/冒号才算一段落定，跨行续行（强调词断在行间）不许起标签
      const allowLabel = !prev || prev.t !== 'para' || prevIsHead || endsSentence;
      let label = '';
      let text = l.text;
      if (boldFid && allowLabel && (l.firstFid === boldFid || entryFids.has(l.firstFid)) && l.label && l.label.length >= 3) {
        if (l.label.length < l.text.length * 0.7) {
          label = l.label;
          text = l.text.slice(l.label.length).replace(/^[\s:：、.\-—]+/, '');
        } else if (!DATE_SPOT_RE.test(l.text) && l.text.length <= 42) {
          label = l.text; // 整行粗体的短行 = 独立小标题（正文在下面几行）
          text = '';
        }
      }
      const labeled = label || /^(.{1,22}[:：])/.test(headTight); // 「主题：…」开头 = 新的要点段
      // 中文排版新段首行缩进 ≈2em：缩进明显 + 上段收尾句号 → 断段
      const indented = prev?._px !== undefined && l.x - prev._px >= bodySize * 1.3;
      if (prev?.t === 'para' && !prevIsHead && !labeled && !indented && !(endsSentence && DATE_SPOT_RE.test(headTight.slice(0, 14))) && !DATE_SPOT_RE.test(headTight.slice(0, 10))) {
        // 同段断行：中文直接接，英文补空格
        prev.text += /[A-Za-z0-9,.;:!?]$/.test(prev.text) && /^[A-Za-z0-9("“']/.test(l.text) ? ' ' + l.text : l.text;
      } else {
        l._px = l.x;
        blocks.push(label ? { t: 'para', label, text } : { t: 'para', text: l.text });
      }
    }
    flushLead(false);
    if (blocks.length || s.sub) out.push({ title: s.title, sub: s.sub, blocks });
  }

  // meta：首章节前的行，多数是「生日：…」这类字段
  const fields = [];
  for (const l of meta) {
    const txt = l.text.replace(/^[\s｜|·•—\-\s]+/, '').trim();
    const m = txt.match(/^([^：:]{1,12})[：:]\s*(.+)$/);
    if (m) fields.push([m[1].trim(), m[2].trim()]);
    else if (txt.length <= 2 && fields.length) { // 断行孤字（「业财融 / 合」的「合」）并回上一行
      fields[fields.length - 1][1] += txt;
    } else if (txt) fields.push(['', txt]);
  }
  return { meta: fields, sections: out };
}

// ---------- 主流程（两遍：先收集行与跨文件水印词表，再解析） ----------
const ids = readdirSync(DIR)
  .filter((f) => f.endsWith('.pdf'))
  .map((f) => basename(f, '.pdf'))
  .filter((id) => !ONLY || id === ONLY)
  .sort();

const bag = new Map(); // id → { lines, twoCol, numPages }
const vocab = new Map(); // 行文本 → 出现过的文件数（识别跨文件水印碎片）
for (const id of ids) {
  const doc = await pdfjs.getDocument({ url: join(DIR, `${id}.pdf`), isEvalSupported: false, disableFontFace: true }).promise;
  const { lines, twoCol } = await pageTexts(doc);
  bag.set(id, { lines, twoCol, numPages: doc.numPages });
  const seenHere = new Set();
  for (const l of lines) {
    const t = l.text;
    // 无中文的短字母数字串才算候选（避免误杀普通公司名）
    if (t.length >= 4 && t.length <= 40 && !/[一-鿿]/.test(t) && /^[A-Za-z0-9_./+~-]+$/.test(t) && !seenHere.has(t)) {
      seenHere.add(t);
      vocab.set(t, (vocab.get(t) ?? 0) + 1);
    }
  }
  await doc.destroy();
}
// 出现在 ≥3 份文件里的 = 平台水印碎片，全局滤掉
const junk = new Set([...vocab.entries()].filter(([, n]) => n >= 3).map(([t]) => t));
if (junk.size && MODE !== 'scan') console.log(`水印词表 ${junk.size} 项: ${[...junk].slice(0, 6).join(' ')}${junk.size > 6 ? ' …' : ''}`);

let piiTotal = 0;
for (const id of ids) {
  const { lines: rawLines, twoCol, numPages } = bag.get(id);
  const lines = rawLines.filter((l) => !junk.has(l.text));
  const chars = lines.reduce((s, l) => s + l.text.length, 0);
  const text = lines.map((l) => l.text).join('\n');
  const cjk = (text.match(/[一-鿿]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const lang = cjk > latin * 2 ? 'zh' : latin > cjk * 2 ? 'en' : 'mix';
  const pii = [];
  if (/1[3-9]\d{9}/.test(text)) pii.push('手机号');
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) pii.push('邮箱');
  if (/\d{6}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]/.test(text)) pii.push('身份证');
  if (pii.length) piiTotal++;

  if (MODE === 'scan') {
    console.log(`${pii.length ? '⚠️ ' : '  '}${id}  ${numPages}页 ${lines.length}行 ${chars}字 ${lang}${twoCol ? ' 双栏' : ''}${pii.length ? '  PII:' + pii.join(',') : ''}`);
  } else {
    const parsed = parseResume(lines);
    if (!parsed || (!parsed.sections.length && !parsed.meta.length) || chars < 400) {
      console.log(`✗ ${id}: 文本层太薄（${chars}字），走图片兜底`);
    } else {
      writeFileSync(join(DIR, `${id}.json`), JSON.stringify({ id, lang, ...parsed }, (k, v) => (k.startsWith('_') ? undefined : v), 1));
      if (MODE === 'preview') {
        console.log(`\n===== ${id} (${lang}) =====`);
        for (const [k, v] of parsed.meta) console.log(`  meta ${k ? k + '：' : ''}${v}`);
        for (const s of parsed.sections) {
          console.log(`§ ${s.title}${s.sub ? ' 〔' + s.sub + '〕' : ''}`);
          for (const b of s.blocks) {
            if (b.t === 'entry') console.log(`  ▸ ${b.title}`);
            else if (b.t === 'list') b.items.forEach((it) => console.log(`    - ${it}`));
            else console.log(`  ¶ ${b.label ? '『' + b.label + '』' : ''}${b.text}`);
          }
        }
      } else console.log(`✓ ${id}.json  meta×${parsed.meta.length} 章节×${parsed.sections.length}`);
    }
  }
}
if (MODE === 'scan') console.log(`\n共 ${ids.length} 份，PII 命中 ${piiTotal} 份`);
