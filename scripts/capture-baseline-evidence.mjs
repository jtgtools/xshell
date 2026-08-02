import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const commandsArgIndex = args.indexOf('--commands');
const outDirArgIndex = args.indexOf('--outdir');

let commandList;
let outDir;
if (commandsArgIndex >= 0) {
  commandList = JSON.parse(args[commandsArgIndex + 1]);
  outDir = outDirArgIndex >= 0 ? args[outDirArgIndex + 1] : null;
} else {
  commandList = [
    { id: 'typecheck', command: 'npm', args: ['run', 'typecheck'], timeoutMs: 300_000 },
    { id: 'build', command: 'npm', args: ['run', 'build'], timeoutMs: 300_000 },
    { id: 'tests', command: 'npm', args: ['test'], timeoutMs: 900_000 },
    { id: 'benchmark-accuracy', command: 'npm', args: ['run', 'benchmark:accuracy'], timeoutMs: 900_000 },
    { id: 'benchmark-assert', command: 'npm', args: ['run', 'benchmark:assert'], timeoutMs: 1_800_000 },
    { id: 'crossval', command: 'npm', args: ['run', 'crossval'], timeoutMs: 1_800_000 },
    { id: 'package-smoke', command: 'npm', args: ['run', 'smoke:package'], timeoutMs: 600_000 },
    { id: 'browser-smoke', command: 'npm', args: ['run', 'smoke:browser'], timeoutMs: 600_000 },
  ];
}

function runName() {
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim().slice(0, 12);
  return `${ts}-${commit}`;
}

function isDirty() {
  try {
    return execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
  } catch {
    return true;
  }
}

outDir ??= join('docs', 'baseline', 'results', runName());
mkdirSync(outDir, { recursive: true });

const startedAt = new Date().toISOString();
const commands = [];

for (const spec of commandList) {
  const record = {
    id: spec.id,
    status: 'notRun',
    wallTimeMs: 0,
    stdoutLog: '',
    stderrLog: '',
  };
  commands.push(record);
  const stdoutLog = join(outDir, `${spec.id}.stdout.log`);
  const stderrLog = join(outDir, `${spec.id}.stderr.log`);
  record.stdoutLog = stdoutLog;
  record.stderrLog = stderrLog;
  const stdout = createWriteStream(stdoutLog);
  const stderr = createWriteStream(stderrLog);
  const started = Date.now();
  await new Promise(resolve => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      record.status = 'timeout';
      record.wallTimeMs = Date.now() - started;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, spec.timeoutMs ?? 300_000);
    let child;
    try {
      const argv = spec.args ?? [];
      child = process.platform === 'win32'
        ? spawn(process.env.ComSpec, ['/c', spec.command, ...argv], { stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn(spec.command, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      record.status = 'infrastructureError';
      record.wallTimeMs = Date.now() - started;
      stderr.write(String(err));
      stderr.end();
      resolve();
      return;
    }
    child.stdout.pipe(stdout);
    child.stderr.pipe(stderr);
    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      record.status = 'infrastructureError';
      record.wallTimeMs = Date.now() - started;
      stderr.write(String(err));
      stderr.end();
      resolve();
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      record.wallTimeMs = Date.now() - started;
      if (signal) {
        record.status = 'timeout';
        record.signal = String(signal);
      } else if (code === 0) {
        record.status = 'pass';
      } else {
        record.status = 'fail';
        record.exitCode = code;
      }
      stdout.end();
      stderr.end();
      resolve();
    });
  });
}

const summary = {
  schemaVersion: 1,
  runId: runName(),
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  dirty: isDirty(),
  startedAt,
  endedAt: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  cpuModel: 'unknown',
  logicalCpuCount: cpus().length,
  totalMemoryBytes: totalmem(),
  commands,
};
writeFileSync(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

const failed = commands.filter(c => c.status !== 'pass');
if (failed.length) {
  console.error(`Baseline capture complete with ${failed.length} non-pass command(s).`);
  process.exit(1);
}
console.log(`Baseline capture complete: ${commands.length} commands, all pass. ${outDir}`);
