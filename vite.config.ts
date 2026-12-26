import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

const cryptoLicense = readFileSync('node_modules/crypto-js/LICENSE', 'utf8').trim();

export default defineConfig({
  build: { target: 'chrome86' },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      generate: ({ userscript, mode }) =>
        mode === 'build' ? `${userscript}\n\n/* CryptoJS\n${cryptoLicense}\n*/` : userscript,
      userscript: {
        name: '18Comic 之路',
        description: 'JM / 18Comic 车牌号划词查询工具',
        license: 'MIT',
        version: '1.2.0',
        author: 'zyf722',
        icon: 'https://www.google.com/s2/favicons?sz=64&domain=18comic.vip',
        namespace: 'https://github.com/zyf722',
        homepageURL: 'https://github.com/zyf722/rt18',
        supportURL: 'https://github.com/zyf722/rt18/issues',
        noframes: true,
        match: [
          '*://weibo.com/*',
          '*://*.weibo.com/*',
          '*://*.weibo.cn/*',
          '*://tieba.baidu.com/*',
          '*://*.bilibili.com/*',
        ],
        connect: ['*'],
      },
    }),
  ],
});
