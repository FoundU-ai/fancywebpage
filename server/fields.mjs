const talentOptions = ['创始人业务助理', '高潜年轻人（具体描述）'];
export const scales = ['50 人以下', '50-200 人', '200-1000 人', '1000 人以上'];
const selectOptions = { talent: talentOptions, scale: scales };

// 两种表结构共用的业务列。单选表另有飞书表单生成的补充内容列。
export const columns = {
  talent: '想找什么样的人',
  company: '企业名称',
  city: '城市',
  scale: '企业规模',
  wechat: '微信联系方式',
  name: '联系人姓名',
  title: '联系人职称',
  note: '想找的人才 · 补充说明',
};
const talentDescColumn = '想找什么样的人-高潜年轻人（具体描述）-补充内容';
const limits = { talent: 20, talentDesc: 80, company: 60, city: 30, scale: 20, wechat: 40, name: 20, title: 30, note: 300 };
const optional = new Set(['talentDesc', 'title', 'note']);

export function parseLead(raw) {
  const values = {};
  for (const [key, max] of Object.entries(limits)) {
    if (key === 'talentDesc' && typeof raw.talent === 'string' && raw.talent.trim() !== talentOptions[1]) continue;
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return null;
    const value = (raw[key] ?? '').trim();
    if (!value && optional.has(key)) continue;
    if (!value || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return null;
    values[key] = value;
  }
  if (!talentOptions.includes(values.talent) || !scales.includes(values.scale)) return null;
  return values;
}

export function toFields(values, mapping) {
  const fields = {};
  for (const [key, column] of Object.entries(mapping)) {
    if (values[key]) fields[column] = values[key];
  }
  // 旧表使用文本列，沿用原来的拼接格式。单选列只能写固定选项。
  if (values.talentDesc && !mapping.talentDesc) fields[mapping.talent] += values.talentDesc;
  return fields;
}

export function resolveColumns(items) {
  const find = name => items.find(item => item?.field_name === name);
  for (const [key, name] of Object.entries(columns)) {
    const field = find(name);
    if (field?.type === 1) continue;
    const required = selectOptions[key];
    if (field?.type !== 3 || !required) return null;
    const options = field.property?.options;
    if (!Array.isArray(options) || !required.every(value => options.some(o => o?.name === value))) return null;
  }
  if (find(columns.talent).type === 1) return columns;
  if (find(talentDescColumn)?.type !== 1) return null;
  return { ...columns, talentDesc: talentDescColumn };
}
