/**
 * npm test for the server.
 *
 * Most suites are plain Node scripts that exit non-zero on failure; ten are
 * written for jest. The old loop ran every file with `node` and stopped at the
 * first jest one with "describe is not defined", so nothing after it was ever
 * run. The server does not install jest — like the linter, it is borrowed
 * from the client.
 *
 *   node scripts/runTests.js [part of a file name]
 */
'use strict';

const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const JEST = path.join(ROOT, '..', 'client', 'node_modules', '.bin', 'jest');
const wanted = process.argv[2] || '';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.test.js'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && f.includes(wanted) && fs.existsSync(path.join(ROOT, f)));

/** Uses jest's globals without bringing its own. */
function isJest(file) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  return /^(describe|test|it|jest)[.(]/m.test(src)
    && !/require\(['"](node:)?(assert|test)(\/strict)?['"]\)/.test(src)
    && !/^(function|const|let) (describe|test|it)\b/m.test(src);
}

const run = (cmd, args) => new Promise((resolve) => {
  const child = spawn(cmd, args, { cwd: ROOT });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', (e) => resolve({ ok: false, out: e.message }));
  child.on('close', (code) => resolve({ ok: code === 0, out }));
});

(async () => {
  const jestFiles = files.filter(isJest);
  const queue = files.filter((f) => !jestFiles.includes(f)).map((f) => ({ name: f, cmd: process.execPath, args: [f] }));
  if (jestFiles.length) {
    queue.unshift({
      name: `${jestFiles.length} jest suites`,
      cmd: JEST,
      args: ['--rootDir', ROOT, '--testEnvironment', 'node', '--silent', '--runTestsByPath', ...jestFiles],
    });
  }
  const total = queue.length;
  const failed = [];
  const worker = async () => {
    while (queue.length) {
      const job = queue.shift();
      const { ok, out } = await run(job.cmd, job.args);
      if (!ok) {
        failed.push(job.name);
        console.error(`FAIL ${job.name}\n${out.slice(-4000)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, os.cpus().length) }, worker));
  if (!files.length || failed.length) {
    console.error(files.length ? `${failed.length} of ${total} failed` : 'no test files matched');
    process.exit(1);
  }
  console.log(`all server tests passed (${files.length} files)`);
})();
