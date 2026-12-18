import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from '#test/helper.js';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../bin/create-admin.sh', import.meta.url));

test('bootstrap admin validates usage and creates a verified passwordless administrator', async (t) => {
  await assert.rejects(run(script, ['Alice']), error => error.code === 1 && error.stdout.includes('Usage:'));

  const { prisma } = await build(t);
  const firstName = 'Anne "Annie"';
  const lastName = "O'Brien\\Smith";
  const email = 'bootstrap-anne@example.com';
  await run(script, [firstName, lastName, email]);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.equal(user.firstName, firstName);
  assert.equal(user.lastName, lastName);
  assert.equal(user.role, 'admin');
  assert.equal(user.emailVerified, true);
  assert.equal(await prisma.account.count({ where: { userId: user.id } }), 0);
});
