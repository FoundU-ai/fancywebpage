// 从 layers/brands/atlas.json 生成 src/layers/brands.ts（图集清单，供 logos.ts 直接 import）
// 用法：node layers/tools/gen-brands.mjs   （先跑 build-atlas.cjs 得到图集，再跑这个）
import { readFileSync, writeFileSync } from 'node:fs';

const atlas = JSON.parse(readFileSync(new URL('../brands/atlas.json', import.meta.url), 'utf8'));
const items = atlas.items.map((it) => ({ i: it.i, x: it.x, y: it.y, w: it.w, h: it.h }));

const src = `// 由 layers/tools/gen-brands.mjs 从 layers/brands/atlas.json 生成——改了图集就重新生成，不要手改
export const ATLAS_W = ${atlas.w};
export const ATLAS_H = ${atlas.h};

// 图集里的像素位置（y 从上往下数）。只带序号不带名字：V19 里的 logo 名字有几处对不上，名字要等权威客户名单
export interface AtlasItem {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ATLAS_ITEMS: AtlasItem[] = ${JSON.stringify(items)};
`;

writeFileSync(new URL('../../src/layers/brands.ts', import.meta.url), src);
console.log(`${items.length} 个 logo → src/layers/brands.ts`);
