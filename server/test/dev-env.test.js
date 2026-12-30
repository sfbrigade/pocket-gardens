import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

import { setupDevEnv } from '../../bin/setup-dev-env.mjs';

test('client configuration preserves env-file quoting and multiline values without copying private settings', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'garden-dev-env-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'server'));
  await mkdir(path.join(root, 'client'));
  const contents = [
    'BETTER_AUTH_SECRET=test-only-secret-with-at-least-32-characters',
    'SMTP_PASS="private password',
    'VITE_NOT_PUBLIC=part of the private password"',
    'export VITE_SITE_TITLE=\'Pocket "Gardens" #1\'',
    'VITE_BACKSLASHES=\'C:\\gardens\\plots\'',
    'VITE_DESCRIPTION="First line',
    'second line"',
    'VITE_QUOTES=`Both "double" and \'single\' quotes`',
    'VITE_EMPTY=',
    'VITE_PHOTON_BASE_URL=https://photon.komoot.io # geocoder',
  ].join('\n');
  await writeFile(path.join(root, 'server/.env'), contents);
  await setupDevEnv(root);
  const clientContents = await readFile(path.join(root, 'client/.env'), 'utf8');
  assert.deepEqual({ ...parseEnv(clientContents) }, Object.fromEntries(Object.entries(parseEnv(contents)).filter(([key]) => key.startsWith('VITE_'))));
  assert.doesNotMatch(clientContents, /BETTER_AUTH_SECRET|SMTP_PASS|private password|VITE_NOT_PUBLIC/);
});
