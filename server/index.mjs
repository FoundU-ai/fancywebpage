import { readConfig } from './config.mjs';
import { createLeadServer } from './leads.mjs';
import { mockConfig, mockFetch } from './mock.mjs';

const mock = process.argv.includes('--mock');
try {
  if (mock && process.env.NODE_ENV === 'production') throw new Error('生产环境禁止启用模拟收件');
  const config = mock ? mockConfig(process.env) : readConfig(process.env);
  const server = createLeadServer(config, mock ? { fetchImpl: mockFetch() } : {});
  server.on('error', error => {
    console.error('收件服务监听失败', error.code);
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    console.log('收件服务已启动', config.port, mock ? '本地模拟，首次提交失败，重试成功，不写表' : '飞书收件');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close());
  }
} catch (error) {
  console.error('无法启动收件服务', error.message);
  process.exitCode = 1;
}
