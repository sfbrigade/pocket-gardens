import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createAdmin } from '../bin/create-admin.js';
import { build } from '#test/helper.js';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../bin/create-admin.sh', import.meta.url));

test('bootstrap admin validates usage and creates a verified passwordless administrator', async (t) => {
  await assert.rejects(run(script, ['Alice']), error => error.code === 1 && error.stdout.includes('Usage:'));

  const app = await build(t);
  const { prisma } = app;
  for (const [firstName, lastName, email] of [
    ['Alice', 'Smith', 'bootstrap-alice@example.com'],
    ['Anne "Annie"', "O'Brien\\Smith", 'bootstrap-anne@example.com'],
  ]) {
    const user = await createAdmin(app.auth, [firstName, lastName, email]);
    assert.equal(user.email, email);
    assert.equal(user.firstName, firstName);
    assert.equal(user.lastName, lastName);
    assert.equal(user.role, 'admin');
    assert.equal(user.emailVerified, true);
    assert.equal(await prisma.account.count({ where: { userId: user.id } }), 0);
  }
});
