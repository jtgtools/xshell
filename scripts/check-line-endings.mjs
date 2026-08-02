import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const binaryExtensions = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.zip', '.tgz', '.gz', '.wasm',
]);
const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'buffer' })
  .toString('utf8').split('\0').filter(Boolean);
const failures = [];
for (const path of paths) {
  if (path.startsWith('docs/baseline/results/')) continue;
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  if (binaryExtensions.has(ext)) continue;
  const data = readFileSync(path);
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    failures.push(`${path}: UTF-8 BOM`);
  }
  if (data.includes(Buffer.from('\r\n'))) failures.push(`${path}: CRLF`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
