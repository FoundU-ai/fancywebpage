// 校验模型修正后的简历 JSON：内容保真 + 结构合法 + 隐私不回流。
// 用法：node scripts/verify-resume-fixes.mjs   （读 /tmp/resume-fixed/，对照 public/data/top2/ 原件）
import { readFileSync, readdirSync } from 'node:fs';

const SRC = 'public/data/top2';
const FIX = '/tmp/resume-fixed';

const sig = (s) => (String(s).match(/[一-鿿A-Za-z0-9]/g) ?? []).sort().join('');
// 只取内容字段（meta kv、章节标题/副题、block 的 title/items/label/text）——
// 结构 key（entry/label/items…）不是内容，结构重排会增减它们，不该计入保真对比
const contentOf = (d) =>
  [
    ...(d.meta ?? []).flat(),
    ...(d.sections ?? []).flatMap((s) => [s.title, s.sub ?? '', ...(s.blocks ?? []).flatMap((b) => [b.title ?? '', ...(b.items ?? []), b.label ?? '', b.text ?? ''])]),
  ].join('');
const fail = [];
const files = readdirSync(FIX).filter((f) => f.endsWith('.json'));

for (const f of files) {
  const orig = JSON.parse(readFileSync(`${SRC}/${f}`, 'utf8'));
  const fixd = JSON.parse(readFileSync(`${FIX}/${f}`, 'utf8'));
  const problems = [];

  // 1. schema：id/lang 不变；sections/blocks 合法、标题非空、block 字段类型正确
  if (fixd.id !== orig.id || fixd.lang !== orig.lang) problems.push('id/lang 被改了');
  if (!Array.isArray(fixd.sections) || !fixd.sections.length) problems.push('sections 丢了');
  for (const s of fixd.sections ?? []) {
    if (!s.title || typeof s.title !== 'string') problems.push(`存在无标题章节（undefined 没改名）`);
    for (const b of s.blocks ?? []) {
      if (!['entry', 'list', 'para'].includes(b.t)) problems.push(`非法 block.t=${b.t}`);
      if (b.t === 'entry' && typeof b.title !== 'string') problems.push('entry 缺 title');
      if (b.t === 'list' && (!Array.isArray(b.items) || b.items.some((i) => typeof i !== 'string'))) problems.push('list.items 不是字符串数组');
      if (b.t === 'para' && (b.text != null && typeof b.text !== 'string')) problems.push('para.text 类型错');
    }
  }

  // 2. 内容保真：内容字段字符多重集——修正后 ⊆ 修正前（只许删不许加，空白/标点自由）
  const before = sig(contentOf(orig));
  const after = sig(contentOf(fixd));
  const cnt = (s) => { const m = new Map(); for (const c of s) m.set(c, (m.get(c) ?? 0) + 1); return m; };
  const mb = cnt(before), ma = cnt(after);
  const lost = [], added = [];
  for (const [c, n] of mb) { const d = n - (ma.get(c) ?? 0); if (d > 0) lost.push(`${c}×${d}`); }
  for (const [c, n] of ma) { const d = n - (mb.get(c) ?? 0); if (d > 0) added.push(`${c}×${d}`); }
  const totalLost = lost.reduce((s, x) => s + Number(x.split('×')[1]), 0);
  const totalAdded = added.reduce((s, x) => s + Number(x.split('×')[1]), 0);
  if (totalLost > 40) problems.push(`删了 ${totalLost} 个字（超过合理水印/噪声删除量）: ${lost.slice(0, 8).join(' ')}`);
  if (totalAdded > 12) problems.push(`加了 ${totalAdded} 个字（内容保真违规）: ${added.slice(0, 8).join(' ')}`);

  // 3. 隐私：手机号/邮箱/身份证不许出现在任何字段
  const text = JSON.stringify(fixd);
  if (/1[3-9]\d{9}/.test(text)) problems.push('出现手机号格式');
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) problems.push('出现邮箱格式');
  if (/\d{6}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]/.test(text)) problems.push('出现身份证格式');

  if (problems.length) fail.push(`${f}\n  ${problems.join('\n  ')}`);
}
if (fail.length) { console.log(`✗ ${fail.length} 份没过校验:\n${fail.join('\n')}`); process.exit(1); }
console.log(`✓ ${files.length} 份全部通过（结构一致、内容保真、隐私干净）`);
