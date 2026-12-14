import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const proxy = { '/api/': 'http://127.0.0.1:8768' };

// 合成一页（光的旅程 → 三层故事 → 候选人地图）的构建配置：不动仓库的 vite.config.ts（那个归地图会话）。
//   root 放在 one/，这一页构建出来就在地址根上（/index.html）；public、src 都用上一级的
//   构建：npm run build（即 npx vite build --config one/vite.config.ts --outDir /tmp/foundu-one --emptyOutDir）
//   预览：npm run preview（即 npx vite preview --config one/vite.config.ts --outDir /tmp/foundu-one --port 5178 --strictPort）
//   预览地址：http://localhost:5178/
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  // 开发时浏览器会把 ../src 规范化为 /src，源码位于 Vite 根目录之外。
  resolve: { alias: { '/src': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { proxy, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  preview: { proxy },
  build: {
    // 让仅能解析 ES2019 的模块浏览器也可加载独立表单。保留原有 CSS 浏览器目标。
    target: ['es2019', 'chrome87', 'edge88', 'firefox78', 'safari14'],
    outDir: fileURLToPath(new URL('../dist', import.meta.url)),
    rollupOptions: {
      input: fileURLToPath(new URL('./index.html', import.meta.url)),
    },
  },
});
