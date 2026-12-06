// node 直接跑 .ts 测试时的解析钩子：源码里的 import 跟仓库约定一致不带扩展名
//（tsconfig 没开 allowImportingTsExtensions），这里替 node 补上。
// 用法：node --import ./layers/tests/register.mjs --test "layers/tests/*.test.ts"
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        // 补了 .ts 也不存在：按原来的路径走，让报错照常抛出
      }
    }
    return nextResolve(specifier, context);
  },
});
