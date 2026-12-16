import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

import { createClient } from '#prisma/client.js';

const migrations = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));
const serverDir = fileURLToPath(new URL('../../', import.meta.url));
const betterAuth = '20261116000000_better_auth';
const dropLegacy = '20261216000000_drop_legacy_user_auth_columns';

test('Better Auth upgrades existing accounts without replacing garden identities', async (t) => {
  const container = await new PostgreSqlContainer('postgres:18.3').start();
  t.after(() => container.stop());
  const databaseUrl = container.getConnectionUri();
  const prisma = createClient(databaseUrl);
  t.after(() => prisma.$disconnect());
  const directory = await mkdtemp(path.join(os.tmpdir(), 'garden-auth-migration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const names = (await readdir(migrations)).filter(name => /^\d+_/.test(name)).sort();
  const script = path.join(directory, 'migrations.sql');
  async function execute (names) {
    const sql = await Promise.all(names.map(name => readFile(path.join(migrations, name, 'migration.sql'), 'utf8')));
    await writeFile(script, sql.join('\n'));
    await promisify(execFile)('npx', ['prisma', 'db', 'execute', '--file', script], {
      cwd: serverDir, env: { ...process.env, DATABASE_URL: databaseUrl },
    });
  }
  await execute(names.filter(name => name < betterAuth));

  const [admin, member] = await prisma.$queryRaw`INSERT INTO "User"
    (id, "firstName", "lastName", email, "hashedPassword", "isAdmin", "deactivatedAt", picture, "createdAt", "updatedAt",
     "passwordResetToken", "passwordResetExpiresAt") VALUES
    ('555740af-17e9-48a3-93b8-d5236dfd2c29', 'Existing', 'Admin', 'Existing.Admin@example.com', 'legacy-placeholder', true, NULL, 'avatar.jpg', '2025-01-01', '2025-01-02',
     gen_random_uuid(), '2025-01-03'),
    ('dab5dff3-360d-4dbb-98dd-1990dfb5c4c5', 'Existing', 'Member', 'member@example.com', 'unused-placeholder', false, '2025-02-01', NULL, '2025-01-01', '2025-02-01',
     NULL, NULL)
    RETURNING *`;
  const legacyValues = () => prisma.$queryRaw`
    SELECT id, "isAdmin", "hashedPassword", "deactivatedAt", "passwordResetToken", "passwordResetExpiresAt"
    FROM "User" WHERE id IN (${admin.id}::uuid, ${member.id}::uuid) ORDER BY id`;
  const [invite] = await prisma.$queryRaw`INSERT INTO "Invite"
    ("firstName", email, "createdById", "acceptedById", "acceptedAt", "updatedAt")
    VALUES ('Existing', ${member.email}, ${admin.id}::uuid, ${member.id}::uuid, ${new Date('2025-01-03')}, now())
    RETURNING *`;
  const person = await prisma.person.create({
    data: { airtableId: 'existing-person', userId: member.id, firstName: 'Existing' },
    omit: { participationAreas: true },
  });
  const [plot] = await prisma.$queryRaw`INSERT INTO "Plot"
    ("airtableId", "lastVolunteerId", "sethsNotes", "updatedAt")
    VALUES ('existing-plot', ${person.id}::uuid, ${'Legacy permission note\nSecond line'}, now())
    RETURNING *`;
  await prisma.plotAssignedVolunteer.create({ data: { plotId: plot.id, personId: person.id } });
  const record = await prisma.maintenanceRecord.create({ data: { airtableId: 'existing-visit', plotId: plot.id, volunteerId: person.id, activity: ['Watering'] } });
  const before = {
    legacy: await legacyValues(),
    invite,
    person,
    plot,
    record: await prisma.maintenanceRecord.findUnique({ where: { id: record.id } }),
    assignments: await prisma.plotAssignedVolunteer.findMany(),
  };

  await execute([betterAuth]);
  const pending = await prisma.user.create({
    data: { firstName: 'Pending', lastName: 'Signup', name: 'Pending Signup', email: 'pending-after-cutover@example.com' },
  });
  assert.equal(pending.emailVerified, false);
  const [signup] = await prisma.$queryRaw`SELECT "hashedPassword" FROM "User" WHERE id = ${pending.id}::uuid`;
  assert.equal(signup.hashedPassword, null, 'Pending signups must be excluded from the verification backfill');
  await execute(names.filter(name => name > betterAuth && name < dropLegacy));
  assert.deepEqual(await legacyValues(), before.legacy);
  assert.equal(await prisma.account.count(), 0, 'Legacy passwords are not imported');
  assert.equal(await prisma.session.count(), 0, 'Legacy sessions are not imported');
  assert.equal(await prisma.verification.count(), 0, 'Legacy reset tokens are not imported');

  // Better Auth may have issued credentials and recovery links between releases.
  const credential = await prisma.account.create({
    data: { userId: admin.id, accountId: admin.id, providerId: 'credential', password: 'better-auth-hash' },
  });
  const recovery = await prisma.verification.create({
    data: { identifier: 'reset-password:test-token-hash', value: admin.id, expiresAt: new Date('2030-01-01') },
  });
  const legacyColumns = () => prisma.$queryRaw`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'User'
      AND column_name IN ('isAdmin', 'hashedPassword', 'deactivatedAt', 'passwordResetToken', 'passwordResetExpiresAt')`;
  assert.equal((await legacyColumns()).length, 5, 'Legacy columns must remain until the removal migration');
  await execute(names.filter(name => name >= dropLegacy));
  assert.deepEqual(await legacyColumns(), [], 'All five legacy columns must be gone');
  assert.deepEqual(await prisma.account.findMany(), [credential]);
  assert.deepEqual(await prisma.verification.findMany(), [recovery]);

  const users = await prisma.user.findMany({ where: { id: { in: [admin.id, member.id] } }, orderBy: { email: 'asc' } });
  assert.deepEqual(users.map(user => user.id), [admin.id, member.id]);
  for (const [old, user] of [[admin, users[0]], [member, users[1]]]) {
    assert.equal(user.email, old.email);
    assert.equal(user.name, `${old.firstName} ${old.lastName}`);
    assert.equal(user.firstName, old.firstName);
    assert.equal(user.lastName, old.lastName);
    assert.equal(user.picture, old.picture);
    assert.equal(user.emailVerified, true, 'Pre-existing Pocket Gardens accounts are trusted as verified during cutover');
    assert.equal(user.role, old.isAdmin ? 'admin' : 'user');
    assert.equal(user.banned, old.deactivatedAt !== null);
    assert.deepEqual(user.createdAt, old.createdAt);
    assert.deepEqual(user.updatedAt, old.updatedAt);
  }
  assert.deepEqual(await prisma.invite.findUnique({ where: { id: invite.id } }), {
    ...before.invite,
    personId: null,
    intendedRole: 'user',
  });
  assert.deepEqual(await prisma.person.findUnique({ where: { id: person.id } }), {
    ...before.person,
    participationAreas: null,
  });
  const { sethsNotes, ...oldPlot } = before.plot;
  assert.deepEqual(await prisma.plot.findUnique({ where: { id: plot.id } }), {
    ...oldPlot,
    staffPermissionNotes: null,
    gardenCareNote: sethsNotes,
    permissionAdditionalNote: null,
    createdById: null,
    gardenCareNoteAuthorId: null,
    permissionAdditionalNoteAuthorId: null,
    environmentalNotesAuthorId: null,
  });
  assert.deepEqual(await prisma.maintenanceRecord.findUnique({ where: { id: record.id } }), before.record);
  assert.deepEqual(await prisma.plotAssignedVolunteer.findMany(), before.assignments);
  assert.equal((await prisma.user.findUnique({ where: { email: 'EXISTING.ADMIN@EXAMPLE.COM' } })).id, admin.id);
  assert.deepEqual(await prisma.user.findUnique({ where: { id: pending.id } }), pending, 'The backfill must leave pending signups unchanged');
  const passwordless = await prisma.user.create({ data: { firstName: 'New', lastName: 'User', name: 'New User', email: 'new@example.com' } });
  assert.equal(passwordless.emailVerified, false, 'New accounts must still default to unverified');
  assert.equal(await prisma.account.count({ where: { userId: passwordless.id } }), 0, 'Signup does not require credentials');
});
