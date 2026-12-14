import { buildChinaBuffers, loadChina } from '../geo';

self.onmessage = async ({ data: url }) => {
  try {
    const data = buildChinaBuffers(await loadChina(url));
    const transfer = Object.values(data).filter(ArrayBuffer.isView).map(a => a.buffer as ArrayBuffer);
    self.postMessage(data, { transfer });
  } catch {
    self.postMessage(null);
  }
};
