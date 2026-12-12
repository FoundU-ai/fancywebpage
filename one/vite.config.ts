import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 合成一页（光的旅程 → 三层故事 → 候选人地图）的构建配置：不动仓库的 vite.config.ts（那个归地图会话）。
//   root 放在 one/，这一页构建出来就在地址根上（/index.html）；public、src 都用上一级的
//   构建：npm run build（即 npx vite build --config one/vite.config.ts --outDir /tmp/foundu-one --emptyOutDir）
//   预览：npm run preview（即 npx vite preview --config one/vite.config.ts --outDir /tmp/foundu-one --port 5178 --strictPort）
//   预览地址：http://localhost:5178/
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  server: { fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  build: {
    rollupOptions: {
      input: fileURLToPath(new URL('./index.html', import.meta.url)),
    },
  },
});
