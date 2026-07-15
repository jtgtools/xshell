import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const roots = ['api.ts', 'index.ts', 'core', 'elements', 'assembly', 'solver', 'postprocess'];
const files = [];
function walk(path) {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) walk(join(path, entry));
  } else if (path.endsWith('.ts')) {
    files.push(path);
  }
}
for (const root of roots) walk(root);

const failures = [];
for (const file of files) {
  if (file.replaceAll('\\', '/') === 'core/errors.ts') continue;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/\bnew\s+Error\s*\(/.test(line) ||
        /\bclass\s+\w+\s+extends\s+Error\b/.test(line) ||
        /\bthrow\s+Error\s*\(/.test(line)) {
      failures.push(`${relative('.', file)}:${index + 1}: ${line.trim()}`);
    }
  });
}

if (failures.length > 0) {
  console.error('Bare Error usage is forbidden in production sources:\n' + failures.join('\n'));
  process.exit(1);
}
console.log(`Typed-error check passed (${files.length} production TypeScript files).`);
