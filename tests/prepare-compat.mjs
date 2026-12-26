// Optional test fixtures only. Never bundle or execute these in the production script.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const files = [
  [
    'github.user.js',
    'https://raw.githubusercontent.com/itorr/nbnhhsh/cd38843730a7c49abe012551ed4c0e6d1491c5aa/nbnhhsh.user.js',
    'f73f41379f17ebc41c50bb5abf830acb25d9cd3f6c7c7ca07edba87cf8afbad8',
  ],
  [
    'github-vue.js',
    'https://lab.magiconch.com/vue.2.6.11.min.js',
    '341a8d78a3928a1f126a9f4fba38e2b5d930144a5806a306c2c8236fd07f134c',
  ],
  [
    'greasyfork.user.js',
    'https://update.greasyfork.org/scripts/398555/1168281/%E8%83%BD%E4%B8%8D%E8%83%BD%E5%A5%BD%E5%A5%BD%E8%AF%B4%E8%AF%9D%EF%BC%9F.user.js',
    '67b09450925e06be6a4d0b50f0132c5a13fea9f26c4ee81c29d78b97c0aabb96',
  ],
  [
    'greasyfork-vue.js',
    'https://cdnjs.cloudflare.com/ajax/libs/vue/2.6.11/vue.min.js',
    '9e0156dd49c03744e79bbea60eebbbb94b5811c1b71b91f5fb38a8270dedfbaf',
  ],
];

const directory = new URL('../output/playwright/compat/', import.meta.url);
mkdirSync(directory, { recursive: true });
const hash = (data) => createHash('sha256').update(data).digest('hex');
for (const [name, url, expected] of files) {
  const path = new URL(name, directory);
  if (!existsSync(path) || hash(readFileSync(path)) !== expected) {
    const data = execFileSync('curl', [
      '-q',
      '-fsSL',
      '--proto',
      '=https',
      '--retry',
      '2',
      '--max-time',
      '30',
      url,
    ]);
    if (hash(data) !== expected) throw Error(`Unexpected SHA-256 for ${name}`);
    writeFileSync(path, data);
  }
  console.log('Verified', name);
}
