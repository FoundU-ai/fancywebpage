// 由 data/top2_redacted.zip 的 _manifest.json 生成（一次性脚本产出，2026-12-13 口径）。
// 每城评分最高的 2 份脱敏简历：PDF 已按 candidate_id 重命名放在 public/data/top2/ 下
// （姓名/电话/邮箱/微信文本移除、证件照区域图像移除、元数据清空），站内弹层预览用。
// 展示口径：评分 <75 的样本不上图（2026-12-13 拍板）——全城都被滤掉的城市直接不建钉。
export interface ResumeSample {
  id: number;      // PDF 文件名 = public/data/top2/<id>.pdf
  rank: 1 | 2;     // 该城的第几份样本
  score: number;   // 简历评分
}

export const RESUMES: Record<string, ResumeSample[]> = {
  '北京': [{ id: 391, rank: 1, score: 95 }, { id: 1059, rank: 2, score: 94 }],
  '上海': [{ id: 837, rank: 1, score: 96 }, { id: 997, rank: 2, score: 91 }],
  '杭州': [{ id: 1165, rank: 1, score: 91 }, { id: 1120, rank: 2, score: 91 }],
  '深圳': [{ id: 903, rank: 1, score: 91 }, { id: 132760, rank: 2, score: 89 }],
  '香港': [{ id: 898, rank: 1, score: 92 }, { id: 130076, rank: 2, score: 88 }],
  '广州': [{ id: 5315, rank: 1, score: 89 }, { id: 692, rank: 2, score: 87 }],
  '厦门': [{ id: 996, rank: 1, score: 89 }, { id: 5309, rank: 2, score: 86 }],
  '苏州': [{ id: 1252, rank: 1, score: 89 }, { id: 943, rank: 2, score: 84 }],
  '汕头': [{ id: 4037, rank: 1, score: 95 }, { id: 3968, rank: 2, score: 78 }],
  '南京': [{ id: 1052, rank: 1, score: 88 }, { id: 878, rank: 2, score: 84 }],
  '成都': [{ id: 132633, rank: 1, score: 85 }, { id: 1209, rank: 2, score: 84 }],
  '武汉': [{ id: 1174, rank: 1, score: 88 }, { id: 441, rank: 2, score: 81 }],
  '纽约': [{ id: 3733, rank: 1, score: 85 }, { id: 131120, rank: 2, score: 83 }],
  '长沙': [{ id: 128545, rank: 1, score: 85 }, { id: 132844, rank: 2, score: 81 }],
  '新加坡': [{ id: 710, rank: 1, score: 85 }, { id: 130412, rank: 2, score: 76 }],
  '首尔': [{ id: 128482, rank: 1, score: 84 }, { id: 128744, rank: 2, score: 76 }],
  '西安': [{ id: 129313, rank: 1, score: 82 }, { id: 866, rank: 2, score: 76 }],
  '郑州': [{ id: 1308, rank: 1, score: 83 }],
  '天津': [{ id: 12821, rank: 1, score: 78 }, { id: 472, rank: 2, score: 78 }],
  '珠海': [{ id: 1069, rank: 1, score: 86 }],
  '无锡': [{ id: 130833, rank: 1, score: 84 }],
  '重庆': [{ id: 436, rank: 1, score: 79 }, { id: 567, rank: 2, score: 75 }],
  '大连': [{ id: 1006, rank: 1, score: 82 }],
  '东莞': [{ id: 129273, rank: 1, score: 80 }],
  '合肥': [{ id: 1114, rank: 1, score: 76 }],
  '常州': [{ id: 978, rank: 1, score: 86 }],
  '沈阳': [{ id: 128571, rank: 1, score: 84 }],
  '柏林': [{ id: 130390, rank: 1, score: 82 }],
  '墨尔本': [{ id: 1192, rank: 1, score: 81 }],
  '泉州': [{ id: 132700, rank: 1, score: 81 }],
  '中山': [{ id: 1219, rank: 1, score: 76 }],
  '济南': [{ id: 785, rank: 1, score: 75 }],
  '青岛': [{ id: 870, rank: 1, score: 75 }],
};
