import { CITY_STATS, type CityStats } from './city-stats';
import type { CountryShape } from './overseas';

// 城市数据 = 真实库统计（city-stats.ts，2026-12-11 全库 4,035 份档案口径）+ 每座城的地理与景观元数据。
// 中国城市取候选人数 ≥3 的 20 座；海外 6 座托在按国家轮廓剪出的小纸形上（见 overseas.ts）。
// 真实经纬度投影会落到画外，部分城市用 at 指定画幅内的象征性落位（方向与真实地理一致）。
export interface City {
  name: string;
  en: string;
  lng: number;
  lat: number;
  /** 画幅内的直接落位（海外城市）：真实经纬度投影出画后，按真实方位给一个象征位置 */
  at?: { x: number; z: number };
  overseas?: boolean;
  /** 底板的国家纸形（海外城市） */
  shape?: CountryShape;
  landmarks: string[]; // 深入后升起的地标剪影原型（见 landmarks.ts）
  water?: 'river' | 'coast'; // 深入后脚下的水系
  note: string;
  stats: CityStats;
}

const S = CITY_STATS;
const city = (
  name: string, en: string, lng: number, lat: number,
  meta: Omit<City, 'name' | 'en' | 'lng' | 'lat' | 'stats'>,
): City => ({ name, en, lng, lat, ...meta, stats: S[name] });

export const CITIES: City[] = [
  city('北京', 'Beijing', 116.41, 39.9, {
    landmarks: ['zun', 'cctv', 'hall', 'tvtower'],
    note: '候选人最多的一座城：字节、百度、京东的大厂人才最密，互联网与 AI 从业者近三成。',
  }),
  city('上海', 'Shanghai', 121.47, 31.23, {
    landmarks: ['pearl', 'twist', 'swfc', 'jinmao'], water: 'river',
    note: '均分最高的一线：名校出身 84%，AI 已评级者近九成 L3 以上，金融与互联网双高地。',
  }),
  city('深圳', 'Shenzhen', 114.06, 22.55, {
    landmarks: ['pingan', 'bullet'], water: 'coast',
    note: '大厂与硬件基因最重：440 位候选人里顶级大厂背景 53 人，AI 能力八成 L3 以上。',
  }),
  city('杭州', 'Hangzhou', 120.15, 30.27, {
    landmarks: ['pagoda', 'bridge'], water: 'river',
    note: '名校浓度 82.5%，电商与 AI 生态滋养出的运营与技术高潜。',
  }),
  city('广州', 'Guangzhou', 113.26, 23.13, {
    landmarks: ['canton', 'twin'], water: 'river',
    note: '消费与互联网人才厚实：已评级 AI 能力全部 L3 以上。',
  }),
  city('苏州', 'Suzhou', 120.58, 31.3, {
    landmarks: ['arch', 'pagoda', 'bridge'], water: 'river',
    note: '名校与名企各半的智造腹地，先进制造与机器人新势力。',
  }),
  city('成都', 'Chengdu', 104.07, 30.57, {
    landmarks: ['panda', 'tvtower'],
    note: '西南高潜聚集地：名校出身 73%，游戏、内容与消费品牌背景。',
  }),
  city('香港', 'Hong Kong', 114.17, 22.32, {
    landmarks: ['prism', 'crown', 'twin'], water: 'coast',
    note: '12 位候选人均出身名校——面向资本市场与出海的双语人才。',
  }),
  city('南京', 'Nanjing', 118.8, 32.06, {
    landmarks: ['bridge', 'crown'], water: 'river',
    note: '高校人才网络核心城市：名校出身 71%，金融与互联网并重。',
  }),
  city('武汉', 'Wuhan', 114.3, 30.59, {
    landmarks: ['bridge', 'tvtower'], water: 'river',
    note: '光谷缩影：5 位候选人均出身名校，技术底色。',
  }),
  city('重庆', 'Chongqing', 106.55, 29.56, {
    landmarks: ['hongya', 'bridge'], water: 'river',
    note: '制造与文旅的商业化人才，名企背景过半。',
  }),
  city('西安', "Xi'an", 108.94, 34.34, {
    landmarks: ['pagoda', 'hall'],
    note: '硬科技底色：已评级 AI 能力全部 L3 以上。',
  }),
  city('天津', 'Tianjin', 117.2, 39.13, {
    landmarks: ['tianjinEye', 'tvtower'], water: 'river',
    note: '京津冀协同里的制造与生物医药人才。',
  }),
  city('长沙', 'Changsha', 112.94, 28.23, {
    landmarks: ['ifs', 'tvtower'], water: 'river',
    note: '新媒体与消费内容人才：任职公司全部来自名企。',
  }),
  city('厦门', 'Xiamen', 118.09, 24.48, {
    landmarks: ['twin', 'tvtower'], water: 'coast',
    note: '均分 79.4 的高分小城：出海与跨境电商的商务人才。',
  }),
  city('合肥', 'Hefei', 117.23, 31.82, {
    landmarks: ['fusion', 'crown'],
    note: '科大系高潜的家乡：名校出身 67%。',
  }),
  city('郑州', 'Zhengzhou', 113.63, 34.75, {
    landmarks: ['erqi', 'pagoda'],
    note: '物流与供应链人才的起点，候选人均出身名校。',
  }),
  city('东莞', 'Dongguan', 113.75, 23.02, {
    landmarks: ['basket', 'twin'],
    note: '智造升级里的年轻工程师，篮球城市的那颗金球。',
  }),
  city('佛山', 'Foshan', 113.12, 23.02, {
    landmarks: ['dragonboat', 'hall'],
    note: '制造名城的下一代产品人，叠滘龙舟与祖庙的故乡。',
  }),
  city('大连', 'Dalian', 121.6, 38.9, {
    landmarks: ['castle', 'twin'], water: 'coast',
    note: '东北软件与外包基地的技术骨干，星海湾畔的城堡。',
  }),
  // ---- 海外：托在国家纸形上，真实经纬度投出画外的按真实方位给象征落位 ----
  city('新加坡', 'Singapore', 108, 9, {
    overseas: true, shape: 'singapore', landmarks: ['mbs', 'bullet'], water: 'coast',
    note: '出海桥头堡：金融与互联网人才的双语支点。',
  }),
  city('首尔', 'Seoul', 126.98, 37.57, {
    overseas: true, at: { x: 30, z: -17 }, shape: 'korea', landmarks: ['nseoul', 'crown'],
    note: '均分 80 的跨国人才支点。',
  }),
  city('纽约', 'New York', -74, 40.71, {
    overseas: true, at: { x: -37, z: -15 }, shape: 'usa', landmarks: ['empire', 'crown'], water: 'coast',
    note: '均分 84 的全球视野样本。',
  }),
  city('悉尼', 'Sydney', 151.21, -33.87, {
    overseas: true, at: { x: 34, z: 22 }, shape: 'australia', landmarks: ['opera', 'tvtower'], water: 'coast',
    note: '南半球的年轻校友网络。',
  }),
  city('墨尔本', 'Melbourne', 144.96, -37.81, {
    overseas: true, at: { x: 33.5, z: 27.5 }, shape: 'australia', landmarks: ['eureka', 'prism'], water: 'coast',
    note: '海外名校网络的又一站。',
  }),
  city('柏林', 'Berlin', 13.4, 52.52, {
    overseas: true, at: { x: -33, z: -24 }, shape: 'germany', landmarks: ['brandenburg', 'tvtower'],
    note: '欧洲的年轻华人高潜。',
  }),
];

/** 页脚与总量文案用的真实总数（2026-12-11 全库口径） */
export const TOTALS = {
  candidates: 4035,
  cities: 41,
  eliteCompany: 745,
  eliteSchool: 1836,
};
