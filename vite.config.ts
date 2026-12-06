import { defineConfig, type Plugin } from 'vite';

// 两个页面：地图（/）与故事（/journey/）。地图页把故事页装进 iframe，两页之间不跳页——见 src/handoff.ts
// 把故事页上的小纸球（src/handoff/guest.ts）注入 journey/index.html：
// journey/ 归另一条线维护，这里不改它的文件，只在 vite 处理这份 html 时挂上脚本
function journeyGuest(): Plugin {
  const tag = '<script type="module" src="/src/handoff/guest.ts"></script>';
  return {
    name: 'foundu:journey-guest',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!/journey/.test(ctx.path || ctx.filename || '')) return html;
        return html.replace('</body>', `  ${tag}\n  </body>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [journeyGuest()],
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        journey: new URL('./journey/index.html', import.meta.url).pathname,
      },
    },
  },
});
