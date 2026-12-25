import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestContainers } from '#test/containers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');

const SLOW_FIRST = [
  'test/lib/airtable-import.test.js',
  'test/routes/api/maintenance-updates.test.js',
  'test/routes/api/people.test.js',
  'test/routes/api/plots.test.js',
  'test/routes/api/maintenance-records.test.js',
  'test/routes/api/admin-plants.test.js',
];

async function findTestFiles (dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await findTestFiles(full));
    } else if (entry.name.endsWith('.test.js')) {
      files.push(path.relative(serverDir, full));
    }
  }
  const rank = (file) => {
    const idx = SLOW_FIRST.indexOf(file);
    return idx === -1 ? SLOW_FIRST.length : idx;
  };
  return files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

const requested = process.argv.slice(2);
const testFiles = requested.length ? requested : await findTestFiles(__dirname);
const concurrency = Number(process.env.TEST_CONCURRENCY) || Math.min(4, Math.max(2, os.availableParallelism()));

const containers = await startTestContainers();
let child;

const cleanupAndExit = async (code) => {
  await containers.stop();
  process.exit(code);
};

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child?.kill(signal);
  });
}

try {
  const exitCode = await new Promise((resolve, reject) => {
    child = spawn(
      process.execPath,
      ['--test', `--test-concurrency=${concurrency}`, ...testFiles],
      {
        cwd: serverDir,
        stdio: 'inherit',
        env: {
          ...process.env,
          NODE_ENV: 'test',
          TEST_SHARED_PG_BASE_URL: containers.pgBaseUrl,
          TEST_SHARED_STORAGE_ENDPOINT: containers.storageEndpoint,
        },
      }
    );
    child.on('error', reject);
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  await cleanupAndExit(exitCode);
} catch (error) {
  console.error(error);
  await cleanupAndExit(1);
}
