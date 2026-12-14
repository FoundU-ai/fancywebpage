// 简历 JSON 共性清洗：抽文本层留下的机械噪声（大字距单字间空格、数字断字、半角标点、括号/引号空格）。
// 结构与语义问题（条目错位、断词、粘连）不在这里处理——那些交给逐份模型审读（resume-fixes 流程）。
// 用法：node scripts/polish-resumes.mjs [--dry]   （--dry 只打印每份的前几处改动，不写盘）
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync } from 'node:fs';

const DIR = 'public/data/top2';
const DRY = process.argv.includes('--dry');

// CJK：汉字 + 常用中文标点（清洗判定用）
const HAN = '\\u4e00-\\u9fff';
const PUNCT = '，。、；：？！「」『』（）《》〈〉【】·—…～“”‘’';
const CJK = HAN + PUNCT;

const fix = (s) => {
  if (!s) return s;
  let t = s;
  // 1. 数字/日期符号的断字空格：202 0.05 → 2020.05、10 /20 20 → 10/2020、1 5% → 15%、07 · 双 → 07·双
  t = t.replace(/(?<=[\d])\s+(?=[\d])/g, '');
  t = t.replace(/(?<=[\d])\s+(?=[/.%+~～:：·-])/g, '');
  t = t.replace(/(?<=[/.%+~～:：·-])\s+(?=[\d])/g, '');
  t = t.replace(/(?<=[-–—])\s+(?=[一-鿿])/g, '');
  // 2. CJK 之间的空格（大字距排版的单字间空格）：驱 动 → 驱动
  t = t.replace(new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'g'), '');
  // 3. CJK 与 latin/数字之间的空格：使用 nocode 工具 → 使用nocode工具（中文简历惯例无空格）。
  //    豁免：日期样式的数字（制药 2017.09 的空格是分隔符，删了日期会粘进公司名）、
  //    & 和 + 两侧（「理工大学 & 南京工业大学」「4 年 + 经验」是并列关系，紧贴反而难读）
  t = t.replace(new RegExp(`(?<=[${CJK}])\\s+(?=[A-Za-z])`, 'g'), '');
  t = t.replace(new RegExp(`(?<=[${CJK}])\\s+(?!\\d{4}\\s*[./年])(?=[0-9])`, 'g'), '');
  t = t.replace(new RegExp(`(?<=[A-Za-z])\\s+(?=[${HAN}${PUNCT}])`, 'g'), '');
  t = t.replace(/(?<=[\d+])\s+(?=[一-鿿])/g, ''); // 10 人团队 → 10人团队（中文惯例数字与量词不空格）
  // latin/数字后的半角逗号分号冒号，后面紧跟汉字 → 也是中文语境，全角化：95%, 替代 → 95%，替代
  t = t.replace(/(?<=[A-Za-z0-9%)])\s*[;:,]\s*(?=[一-鿿])/g, (m) => (m.includes(',') ? '，' : m.includes(';') ? '；' : '：'));
  // 4. CJK 语境的半角标点连空格一起全角化：项目描述: 内容 → 项目描述：内容
  t = t.replace(new RegExp(`(?<=[${HAN}${PUNCT}])\\s*[;:,]\\s*`, 'g'), (m) => (m.includes(',') ? '，' : m.includes(';') ? '；' : '：'));
  t = t.replace(new RegExp(`(?<=[${HAN}${PUNCT}])\\s*[?!]\\s*`, 'g'), (m) => (m.includes('!') ? '！' : '？'));
  // 句号：半角句点前面是汉字（不是小数点/缩写）——只转「汉字.」且后面不是数字的（2017.09 不动）
  t = t.replace(new RegExp(`(?<=[${HAN}])\\.(?!\\d)`, 'g'), '。');
  // 括号按整对全角化：紧贴（或隔一个空格）在汉字/中文标点后的括号对 → 先整对转全角（连空格吃掉）；
  // 再处理内容含汉字的（如「(Drug Discovery 公司名」）。纯 latin 独立的括号（如 (UCL)）保持半角。
  t = t.replace(new RegExp(`(?<=[${HAN}${PUNCT}]) ?\\(([^()]*)\\)`, 'g'), (_, inner) => `（${inner.trim()}）`);
  t = t.replace(new RegExp(`\\(([^()]*(?:[${HAN}])[^()]*)\\)`, 'g'), (_, inner) => `（${inner.trim()}）`);
  // 全角括号/引号紧跟在 latin 后时收掉之间的空格：WPS （金山办公） → WPS（金山办公）
  t = t.replace(/(?<=[A-Za-z0-9)])\s+(?=[（「『“])/g, '');
  // 全角标点后残留的空格删掉（中文里标点后不空格）
  t = t.replace(new RegExp(`(?<=[，。；：？！）」』】])\\s+(?=[^\\s])`, 'g'), '');
  // 5. 直引号 → 中文弯引号（按出现顺序交替开闭）
  let open = true;
  t = t.replace(/"/g, () => {
    const q = open ? '“' : '”';
    open = !open;
    return q;
  });
  // 6. latin 间多空格收成一个、去首尾
  t = t.replace(/ {2,}/g, ' ').replace(/^\s+|\s+$/g, '');
  return t;
};

// entry title 特例：日期分隔「2020.05 - 2022.06」清洗后变「2020.05-2022.06」，renderDoc 的
// splitEntryDate 靠尾部 token 摘日期，不受影响；title 里公司名与职位的分隔空格若被清掉，
// 由逐份审读阶段把结构修顺（这里不做 title 特判，保持规则简单可预期）。

mkdirSync('/tmp/resume-backup', { recursive: true });
let touched = 0;
for (const f of readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
  const path = `${DIR}/${f}`;
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const before = JSON.stringify(doc);
  // meta 的值跳过清洗：那里的空格是抽取时拼进来的字段分隔（生日+学历一行），删了会粘连，
  // 拼接错乱本身要靠逐份审读重排
  const walk = (o) => {
    if (typeof o === 'string') return fix(o);
    if (Array.isArray(o)) return o.map(walk);
    if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v)]));
    return o;
  };
  const { meta, ...rest } = doc;
  const cleaned = walk(rest);
  cleaned.meta = meta;
  const after = JSON.stringify(cleaned);
  if (after === before) continue;
  touched++;
  if (DRY) {
    const a = JSON.parse(before), b = JSON.parse(after);
    const diffs = [];
    const cmp = (x, y, at) => {
      if (typeof x === 'string' && typeof y === 'string' && x !== y) diffs.push([at, x, y]);
      else if (Array.isArray(x)) x.forEach((v, i) => cmp(v, y?.[i], `${at}[${i}]`));
      else if (x && typeof x === 'object') Object.entries(x).forEach(([k, v]) => cmp(v, y?.[k], `${at}.${k}`));
    };
    cmp(a, b, '');
    console.log(`\n${f}  (${diffs.length} 处)`);
    for (const [at, x, y] of diffs.slice(0, 3)) console.log(`  ${at}\n    - ${x.slice(0, 72)}\n    + ${y.slice(0, 72)}`);
  } else {
    copyFileSync(path, `/tmp/resume-backup/${f}`);
    writeFileSync(path, after);
  }
}
console.log(DRY ? `\n[dry] 会有 ${touched} 份改动` : `\n已清洗 ${touched} 份（原文件备份在 /tmp/resume-backup/）`);
