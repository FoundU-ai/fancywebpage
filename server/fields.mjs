const talentOptions = ['创始人业务助理', '高潜年轻人（具体描述）'];
export const scales = ['50 人以下', '50-200 人', '200-1000 人', '1000 人以上'];

// 只有这里的列能进入飞书请求。talentDesc 合并到人才类型，不单独建列。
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
const limits = { talent: 20, talentDesc: 80, company: 60, city: 30, scale: 20, wechat: 40, name: 20, title: 30, note: 300 };
const optional = new Set(['talentDesc', 'title', 'note']);

export function toFields(raw) {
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
  if (values.talentDesc) values.talent += values.talentDesc;
  const fields = {};
  for (const [key, column] of Object.entries(columns)) {
    if (values[key]) fields[column] = values[key];
  }
  return fields;
}

export function validSchema(items) {
  return Object.values(columns).every(name => {
    const field = items.find(item => item?.field_name === name);
    if (field?.type === 1) return true; // 文本，包括自由填写的人才描述
    if (name !== columns.scale || field?.type !== 3) return false;
    const options = field.property?.options;
    return Array.isArray(options) && scales.every(scale => options.some(o => o?.name === scale));
  });
}
