// 由 data/city_talent_stats.json 生成（gen 脚本一次性产出，2026-12-11 全库口径）。
// 口径：占比类指标均只把有效人群算进分母——名校/名企按已标注人群、80+ 高分按 70+ 人群、
// AI 档位按已评级人群；未标注/未打分一律不计入比例。

export interface CityStats {
  candidates: number;   // 候选人
  scored: number;       // 已打分人数
  avg: number;          // 已打分均分
  s80plus: number;      // 80 分及以上（90+/86-89/80-85 合计）
  s70plus: number;      // 70 分及以上（80+ 占比的分母）
  schoolPct: number;    // 名校背景占比（按已标注学校人群）
  companyPct: number;   // 名企背景占比（按已标注任职公司人群）
  bigTech: number;      // 顶级大厂/大厂在职人数
  unicorn: number;      // 独角兽在职人数
  f500: number;         // 世界 500 强在职人数
  listed: number;       // 上市公司在职人数
  industries: [string, number][];  // TOP 行业（人数降序）
  ai: { l3: number; l4: number; total: number };  // AI 能力档位（total = 已评级人数）
  companies: [string, number][];   // 名企背景 TOP 公司
}

export const CITY_STATS: Record<string, CityStats> = {
  '北京': { candidates: 505, scored: 504, avg: 73.7, s80plus: 169, s70plus: 386, schoolPct: 67.8, companyPct: 41.9, bigTech: 66, unicorn: 58, f500: 7, listed: 43, industries: [['互联网与人工智能', 146], ['金融服务', 50], ['教育与培训', 40], ['文化传媒与娱乐', 35]], ai: { l3: 22, l4: 23, total: 63 }, companies: [['字节跳动', 7], ['滴滴', 4], ['快手', 3], ['百度', 3], ['京东', 2]] },
  '上海': { candidates: 293, scored: 277, avg: 77.5, s80plus: 130, s70plus: 242, schoolPct: 83.9, companyPct: 47.4, bigTech: 60, unicorn: 47, f500: 16, listed: 37, industries: [['互联网与人工智能', 85], ['金融服务', 43], ['消费品与零售', 35], ['企业与专业服务', 23]], ai: { l3: 28, l4: 16, total: 49 }, companies: [['字节跳动', 8], ['拼多多', 5], ['追觅科技', 3], ['中智管理咨询', 2], ['美团', 2]] },
  '深圳': { candidates: 440, scored: 438, avg: 73.1, s80plus: 124, s70plus: 324, schoolPct: 61.0, companyPct: 40.6, bigTech: 53, unicorn: 35, f500: 14, listed: 26, industries: [['互联网与人工智能', 108], ['金融服务', 71], ['消费品与零售', 46], ['医疗与生命科学', 31]], ai: { l3: 21, l4: 19, total: 48 }, companies: [['腾讯', 4], ['华为', 3], ['广发证券', 2], ['深圳华大基因', 2], ['中兴通讯', 2]] },
  '杭州': { candidates: 65, scored: 65, avg: 77.5, s80plus: 30, s70plus: 56, schoolPct: 82.5, companyPct: 41.9, bigTech: 13, unicorn: 6, f500: 1, listed: 9, industries: [['互联网与人工智能', 24], ['消费品与零售', 7], ['金融服务', 7], ['能源与新材料', 4]], ai: { l3: 5, l4: 3, total: 10 }, companies: [['字节跳动', 2], ['小米', 2], ['华为', 1], ['浙商证券', 1]] },
  '广州': { candidates: 64, scored: 64, avg: 74.6, s80plus: 20, s70plus: 51, schoolPct: 56.1, companyPct: 31.4, bigTech: 4, unicorn: 8, f500: 1, listed: 2, industries: [['互联网与人工智能', 18], ['消费品与零售', 12], ['企业与专业服务', 6], ['医疗与生命科学', 5]], ai: { l3: 4, l4: 3, total: 7 }, companies: [['趣丸网络', 1]] },
  '苏州': { candidates: 44, scored: 43, avg: 69.8, s80plus: 5, s70plus: 28, schoolPct: 58.3, companyPct: 58.3, bigTech: 5, unicorn: 9, f500: 4, listed: 2, industries: [['互联网与人工智能', 5], ['先进制造与机器人', 5], ['消费品与零售', 5], ['企业与专业服务', 4]], ai: { l3: 3, l4: 1, total: 4 }, companies: [['追觅', 1], ['奇瑞集团', 1], ['大寰机器人', 1]] },
  '成都': { candidates: 16, scored: 16, avg: 73.2, s80plus: 6, s70plus: 13, schoolPct: 73.3, companyPct: 50.0, bigTech: 2, unicorn: 0, f500: 1, listed: 2, industries: [['互联网与人工智能', 4], ['能源与新材料', 3], ['医疗与生命科学', 2], ['企业与专业服务', 1]], ai: { l3: 1, l4: 2, total: 4 }, companies: [['招商局海通贸易', 1]] },
  '香港': { candidates: 12, scored: 12, avg: 75.5, s80plus: 5, s70plus: 9, schoolPct: 100.0, companyPct: 55.6, bigTech: 2, unicorn: 3, f500: 2, listed: 1, industries: [['互联网与人工智能', 3], ['房地产与建筑', 2], ['企业与专业服务', 2], ['金融服务', 2]], ai: { l3: 0, l4: 1, total: 1 }, companies: [['广东袋鼠妈妈', 1], ['长江证券', 1], ['安永', 1]] },
  '南京': { candidates: 8, scored: 8, avg: 77.0, s80plus: 3, s70plus: 7, schoolPct: 71.4, companyPct: 57.1, bigTech: 2, unicorn: 2, f500: 0, listed: 1, industries: [['金融服务', 2], ['房地产与建筑', 2], ['互联网与人工智能', 2], ['教育与培训', 1]], ai: { l3: 1, l4: 0, total: 1 }, companies: [['中航证券', 1], ['上海找钢网集团', 1], ['TCL 雷鸟', 1], ['中信证券', 1]] },
  '武汉': { candidates: 5, scored: 5, avg: 77.4, s80plus: 2, s70plus: 4, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['互联网与人工智能', 2], ['消费品与零售', 2], ['农业与农食科技', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '重庆': { candidates: 3, scored: 3, avg: 75.3, s80plus: 0, s70plus: 3, schoolPct: 66.7, companyPct: 66.7, bigTech: 2, unicorn: 0, f500: 2, listed: 0, industries: [['互联网与人工智能', 2], ['企业与专业服务', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '西安': { candidates: 6, scored: 6, avg: 74.7, s80plus: 1, s70plus: 6, schoolPct: 60.0, companyPct: 50.0, bigTech: 1, unicorn: 1, f500: 0, listed: 0, industries: [['互联网与人工智能', 3], ['医疗与生命科学', 1], ['汽车与出行', 1], ['房地产与建筑', 1]], ai: { l3: 2, l4: 0, total: 2 }, companies: [['滴滴', 1], ['华为', 1]] },
  '天津': { candidates: 11, scored: 11, avg: 67.9, s80plus: 0, s70plus: 5, schoolPct: 66.7, companyPct: 50.0, bigTech: 2, unicorn: 1, f500: 1, listed: 2, industries: [['互联网与人工智能', 3], ['房地产与建筑', 2], ['金融服务', 1], ['本地生活与文旅', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [['海底捞', 1], ['沃尔玛', 1]] },
  '长沙': { candidates: 21, scored: 20, avg: 66.7, s80plus: 4, s70plus: 12, schoolPct: 50.0, companyPct: 100.0, bigTech: 3, unicorn: 1, f500: 0, listed: 0, industries: [['互联网与人工智能', 5], ['金融服务', 3], ['消费品与零售', 2], ['企业与专业服务', 2]], ai: { l3: 0, l4: 0, total: 1 }, companies: [['信也科技', 1], ['华润雪花啤酒', 1], ['民生银行', 1]] },
  '厦门': { candidates: 5, scored: 5, avg: 79.4, s80plus: 3, s70plus: 4, schoolPct: 100.0, companyPct: 50.0, bigTech: 1, unicorn: 0, f500: 0, listed: 1, industries: [['互联网与人工智能', 3], ['企业与专业服务', 1], ['教育与培训', 1]], ai: { l3: 0, l4: 1, total: 1 }, companies: [['腾讯', 1]] },
  '合肥': { candidates: 3, scored: 3, avg: 70.0, s80plus: 0, s70plus: 2, schoolPct: 66.7, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['金融服务', 2], ['企业与专业服务', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '郑州': { candidates: 4, scored: 4, avg: 67.5, s80plus: 1, s70plus: 2, schoolPct: 100.0, companyPct: 50.0, bigTech: 1, unicorn: 0, f500: 1, listed: 1, industries: [['物流与供应链', 1], ['医疗与生命科学', 1], ['汽车与出行', 1], ['消费品与零售', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '东莞': { candidates: 6, scored: 6, avg: 65.3, s80plus: 1, s70plus: 1, schoolPct: 50.0, companyPct: 66.7, bigTech: 1, unicorn: 1, f500: 0, listed: 0, industries: [['互联网与人工智能', 2], ['消费品与零售', 1], ['本地生活与文旅', 1], ['房地产与建筑', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [['华为技术', 1]] },
  '佛山': { candidates: 3, scored: 3, avg: 66.7, s80plus: 0, s70plus: 2, schoolPct: 33.3, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['房地产与建筑', 1], ['教育与培训', 1], ['半导体与电子硬件', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '大连': { candidates: 3, scored: 3, avg: 72.0, s80plus: 1, s70plus: 1, schoolPct: 66.7, companyPct: 50.0, bigTech: 1, unicorn: 0, f500: 0, listed: 1, industries: [['互联网与人工智能', 2], ['金融服务', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [['百度', 1]] },
  '新加坡': { candidates: 4, scored: 4, avg: 74.8, s80plus: 1, s70plus: 3, schoolPct: 75.0, companyPct: 33.3, bigTech: 0, unicorn: 1, f500: 0, listed: 0, industries: [['金融服务', 1], ['互联网与人工智能', 1], ['物流与供应链', 1], ['文化传媒与娱乐', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [['中国物流海外', 1]] },
  '首尔': { candidates: 2, scored: 2, avg: 80.0, s80plus: 1, s70plus: 2, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['互联网与人工智能', 1], ['房地产与建筑', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '纽约': { candidates: 2, scored: 2, avg: 84.0, s80plus: 2, s70plus: 2, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['互联网与人工智能', 1], ['消费品与零售', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '悉尼': { candidates: 1, scored: 1, avg: 69.0, s80plus: 0, s70plus: 0, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['企业与专业服务', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '墨尔本': { candidates: 1, scored: 1, avg: 81.0, s80plus: 1, s70plus: 1, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['教育与培训', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
  '柏林': { candidates: 1, scored: 1, avg: 82.0, s80plus: 1, s70plus: 1, schoolPct: 100.0, companyPct: 0.0, bigTech: 0, unicorn: 0, f500: 0, listed: 0, industries: [['企业与专业服务', 1]], ai: { l3: 0, l4: 0, total: 0 }, companies: [] },
};

/** 全库口径：地图页脚与总量文案用的真实总数 */
export const DB_SUMMARY = {
  total: 4035,
  cities: 41,
  scored: 3593,
  avgScore: 71.4,
  eliteSchool: 1836,
  eliteCompany: 745,
  aiL3plus: 205,
  aiRated: 253,
  generatedAt: '2026-12-11',
} as const;
