import { defineConfig } from 'vite';

// 三层故事页的独立构建配置，不动仓库的 vite.config.ts（那个归地图会话）。
//   只打包三层页：npx vite build --config layers/vite.build.config.ts --outDir /tmp/layers-dist --emptyOutDir
//   整站合并包（地图 / 旅程 / 三层在同一地址下，点地球进地图的交棒才走得通）：
//     npx vite build --outDir /tmp/foundu-full --emptyOutDir                         ← 仓库配置：地图 + 旅程
//     npx vite build --config layers/vite.build.config.ts --outDir /tmp/foundu-full  ← 三层页并进同一目录（不要 --emptyOutDir）
//   预览：npx vite preview --config layers/vite.build.config.ts --outDir /tmp/foundu-full --port 5177 --strictPort
//   预览地址：http://localhost:5177/layers/（地图 / 与 旅程 /journey/ 在同一地址下）
export default defineConfig({
  build: {
    rollupOptions: {
      input: { layers: new URL('./index.html', import.meta.url).pathname },
    },
  },
});
