import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const npm = process.env.npm_execpath ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
const npmArgs = process.env.npm_execpath ? [process.env.npm_execpath] : [];
const temp = mkdtempSync(join(tmpdir(), 'xshell-browser-smoke-'));
const packDir = join(temp, 'pack');
const appDir = join(temp, 'app');
mkdirSync(packDir);
mkdirSync(appDir);

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 180_000,
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  }
  return result.stdout ?? '';
}

let server;
let browser;
try {
  const packed = JSON.parse(run(npm, [...npmArgs, 'pack', '--json', '--pack-destination', packDir], projectRoot))[0];
  const tarball = join(packDir, basename(packed.filename));
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({ private: true, type: 'module' }, null, 2));
  run(npm, [...npmArgs, 'install', tarball, '--ignore-scripts', '--no-audit', '--no-fund'], appDir);
  writeFileSync(join(appDir, 'index.html'), '<!doctype html><div id="status">running</div><script type="module" src="/main.js"></script>');
  writeFileSync(join(appDir, 'main.js'), `
import { analyze, generateRectMesh } from '@jtgtools/xshell';
window.__xshellSmoke = { done: false };
try {
  const mesh = generateRectMesh(1, 1, 1, 1, 'MITC4', { E: 30e9, nu: 0.2 }, 0.1);
  const boundaryConditions = mesh.nodes.flatMap(node =>
    [0, 1, 2, 3, 4, 5].map(dof => ({ nodeId: node.id, dof, value: 0 }))
  );
  const result = await analyze({
    model: { ...mesh, boundaryConditions },
    loadCases: [{ id: 'P', loads: [{ type: 'pressure', elementIds: [0], value: -1000 }] }],
    options: { worker: 'auto', resultDetail: 'displacements' },
  });
  let remoteError;
  try {
    await analyze({
      model: {
        nodes: [{ id: 0, x: 0, y: 0, z: 0 }],
        elements: [{
          id: 0, type: 'DKT', nodeIds: [0, 1, 2],
          material: { E: 30e9, nu: 0.2 }, thickness: 0.1,
        }],
      },
      loadCases: [{ id: 'invalid', loads: [] }],
      options: { worker: 'auto' },
    });
  } catch (error) {
    remoteError = { code: error?.code, name: error?.name };
  }
  let nestedRemoteError;
  try {
    await analyze({
      model: { ...mesh, boundaryConditions, constraints: [null] },
      loadCases: [{ id: 'invalid-nested', loads: [] }],
      options: { worker: 'auto', resultDetail: 'displacements' },
    });
  } catch (error) {
    nestedRemoteError = { code: error?.code, name: error?.name };
  }
  window.__xshellSmoke = {
    done: true,
    executionMode: result.metadata.executionMode,
    warnings: result.metadata.warnings,
    remoteError,
    nestedRemoteError,
  };
} catch (error) {
  window.__xshellSmoke = { done: true, error: String(error?.stack ?? error) };
}
`);

  server = await createServer({
    root: appDir,
    logLevel: 'error',
    server: {
      host: '127.0.0.1', port: 0, strictPort: false,
      // Windows may spell the temp directory through its 8.3 alias in the
      // browser request while Node reports the long path.
      fs: { strict: false },
    },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error('Vite did not expose a local URL');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(() => window.__xshellSmoke?.done === true, undefined, { timeout: 30_000 });
  const result = await page.evaluate(() => window.__xshellSmoke);
  if (result.error) throw new Error(`Browser analysis failed: ${result.error}`);
  if (result.executionMode !== 'worker') {
    throw new Error(`Expected browser worker execution, got ${result.executionMode}; warnings: ${result.warnings?.join('; ')}`);
  }
  if (result.remoteError?.code !== 'E_VALIDATION' || result.remoteError?.name !== 'ValidationError') {
    throw new Error(`Worker error serialization failed: ${JSON.stringify(result.remoteError)}`);
  }
  if (result.nestedRemoteError?.code !== 'E_VALIDATION' ||
      result.nestedRemoteError?.name !== 'ValidationError') {
    throw new Error(`Nested worker error serialization failed: ${JSON.stringify(result.nestedRemoteError)}`);
  }
  console.log('Browser worker smoke passed (executionMode=worker, typed remote errors restored).');
} finally {
  await browser?.close();
  await server?.close();
  rmSync(temp, { recursive: true, force: true });
}
