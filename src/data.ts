// 城市数据。候选人数量按 1,000+ 份真实档案的比例放大到「10,000+」口径；
// 企业数量与方向/行业构成为示意数据（Jenny 2026-12-05 确认可虚造，前端效果优先）。
export interface City {
  name: string;
  en: string;
  lng: number;
  lat: number;
  candidates: number;
  enterprises: number;
  directions: string[]; // 主要方向，按人数降序
  industries: string[]; // 重点行业，按企业数降序
  note: string;
  landmarks: string[]; // 深入后升起的地标剪影原型（见 landmarks.ts）
  water?: 'river' | 'coast'; // 深入后脚下的水系
}

export const CITIES: City[] = [
  { name: '北京', en: 'Beijing', lng: 116.41, lat: 39.9, candidates: 2240, enterprises: 118,
    directions: ['产品探索', '技术 / AI', '创始人助理'], industries: ['互联网 · AI', '企业服务', '金融保险'],
    note: '产品探索型密度最高的一座城，创始人业务助理岗位最集中。', landmarks: ['zun', 'cctv', 'hall', 'tvtower'] },
  { name: '上海', en: 'Shanghai', lng: 121.47, lat: 31.23, candidates: 1760, enterprises: 96,
    directions: ['商业 / 战略', '投资 / 研究', '产品探索'], industries: ['金融保险', '消费零售', '生物医药'],
    note: '商业与投资背景的高潜最密，消费与金融类企业最多。', landmarks: ['pearl', 'twist', 'swfc', 'jinmao'], water: 'river' },
  { name: '深圳', en: 'Shenzhen', lng: 114.06, lat: 22.55, candidates: 1720, enterprises: 92,
    directions: ['增长经营', '技术 / AI', '运营 / 增长'], industries: ['智能智造', '互联网 · AI', '消费零售'],
    note: '增长经营型的主场，硬件与出海企业扎堆。', landmarks: ['bullet', 'crown', 'twin'], water: 'coast' },
  { name: '杭州', en: 'Hangzhou', lng: 120.15, lat: 30.27, candidates: 640, enterprises: 52,
    directions: ['运营 / 增长', '市场 / 品牌', '产品探索'], industries: ['互联网 · AI', '文化娱乐', '消费零售'],
    note: '电商与内容生态培养出来的运营与增长人才。', landmarks: ['pagoda', 'bridge'], water: 'river' },
  { name: '广州', en: 'Guangzhou', lng: 113.26, lat: 23.13, candidates: 540, enterprises: 44,
    directions: ['商业 / 战略', '市场 / 品牌', '项目管理'], industries: ['消费零售', '生活服务', '文化娱乐'],
    note: '消费品牌的 BD 与市场人才储备最厚。', landmarks: ['canton', 'twin'], water: 'river' },
  { name: '苏州', en: 'Suzhou', lng: 120.58, lat: 31.3, candidates: 420, enterprises: 30,
    directions: ['项目管理', '技术 / AI', '数据'], industries: ['智能智造', '生物医药', '企业服务'],
    note: '制造与生物医药企业多，项目管理型人才最抢手。', landmarks: ['arch', 'pagoda', 'bridge'], water: 'river' },
  { name: '香港', en: 'Hong Kong', lng: 114.17, lat: 22.32, candidates: 240, enterprises: 18,
    directions: ['投资 / 研究', '商业 / 战略', '金融'], industries: ['金融保险', '企业服务', '消费零售'],
    note: '面向出海与资本市场的双语高潜。', landmarks: ['prism', 'crown', 'twin'], water: 'coast' },
  { name: '成都', en: 'Chengdu', lng: 104.07, lat: 30.57, candidates: 360, enterprises: 16,
    directions: ['运营 / 增长', '内容 / 市场', '产品探索'], industries: ['文化娱乐', '消费零售', '生活服务'],
    note: '游戏、内容与消费品牌的年轻运营人才。', landmarks: ['tvtower', 'twist'] },
  { name: '南京', en: 'Nanjing', lng: 118.8, lat: 32.06, candidates: 320, enterprises: 14,
    directions: ['技术 / AI', '产品探索', '项目管理'], industries: ['互联网 · AI', '智能智造', '教育 · 知识付费'],
    note: '高校人才网络的核心城市之一。', landmarks: ['pagoda', 'crown', 'hall'], water: 'river' },
  { name: '武汉', en: 'Wuhan', lng: 114.3, lat: 30.59, candidates: 280, enterprises: 12,
    directions: ['技术 / AI', '数据', '产品探索'], industries: ['互联网 · AI', '生物医药', '教育 · 知识付费'],
    note: '武大、华科输送的技术与产品人才。', landmarks: ['bridge', 'tvtower'], water: 'river' },
  { name: '重庆', en: 'Chongqing', lng: 106.55, lat: 29.56, candidates: 220, enterprises: 9,
    directions: ['商业 / 战略', '运营 / 增长', '项目管理'], industries: ['智能智造', '生活服务', '文化娱乐'],
    note: '制造与文旅企业的商业化人才。', landmarks: ['twin', 'bridge'], water: 'river' },
  { name: '西安', en: "Xi'an", lng: 108.94, lat: 34.34, candidates: 180, enterprises: 7,
    directions: ['技术 / AI', '项目管理', '数据'], industries: ['智能智造', '企业服务', '教育 · 知识付费'],
    note: '硬科技方向的技术型高潜。', landmarks: ['pagoda', 'hall'] },
  { name: '天津', en: 'Tianjin', lng: 117.2, lat: 39.13, candidates: 190, enterprises: 6,
    directions: ['项目管理', '商业 / 战略', '技术 / AI'], industries: ['生物医药', '智能智造', '金融保险'],
    note: '京津冀协同中的制造与医药人才。', landmarks: ['tvtower', 'crown', 'bridge'], water: 'river' },
  { name: '长沙', en: 'Changsha', lng: 112.94, lat: 28.23, candidates: 160, enterprises: 6,
    directions: ['运营 / 增长', '市场 / 品牌', '内容'], industries: ['文化娱乐', '消费零售', '生活服务'],
    note: '新媒体与消费品牌的内容型选手。', landmarks: ['twin', 'tvtower'], water: 'river' },
  { name: '厦门', en: 'Xiamen', lng: 118.09, lat: 24.48, candidates: 140, enterprises: 5,
    directions: ['商业 / 战略', '市场 / 品牌', '运营 / 增长'], industries: ['消费零售', '互联网 · AI', '生活服务'],
    note: '出海与跨境电商的商务人才。', landmarks: ['twin', 'hall'], water: 'coast' },
  { name: '青岛', en: 'Qingdao', lng: 120.38, lat: 36.07, candidates: 120, enterprises: 4,
    directions: ['项目管理', '商业 / 战略', '数据'], industries: ['智能智造', '消费零售', '生物医药'],
    note: '家电与制造巨头的项目型人才培养地。', landmarks: ['crown', 'hall', 'twin'], water: 'coast' },
  { name: '合肥', en: 'Hefei', lng: 117.23, lat: 31.82, candidates: 100, enterprises: 4,
    directions: ['技术 / AI', '数据', '产品探索'], industries: ['智能智造', '互联网 · AI', '企业服务'],
    note: '科大系的技术型高潜。', landmarks: ['twin', 'crown'] },
];

export const TOTALS = {
  candidates: CITIES.reduce((s, c) => s + c.candidates, 0),
  enterprises: CITIES.reduce((s, c) => s + c.enterprises, 0),
};
