import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

import { postgresImage } from '#test/container-images.js';

test('garden Display IDs backfill in creation order and preserve custom titles', async t => {
  const baseUrl = process.env.TEST_SHARED_PG_BASE_URL;
  let client;
  if (baseUrl) {
    // template1 already exercises the empty migration before loading fixtures.
    // Use template0 to upgrade real rows from the previous schema.
    const admin = new pg.Client({ connectionString: `${baseUrl}/postgres` });
    await admin.connect();
    const db = `display_id_${process.pid}`;
    client = new pg.Client({ connectionString: `${baseUrl}/${db}` });
    t.after(async () => {
      try {
        await client.end();
        await admin.query(`DROP DATABASE IF EXISTS "${db}"`);
      } finally {
        await admin.end();
      }
    });
    await admin.query(`CREATE DATABASE "${db}" TEMPLATE template0`);
  } else {
    process.env.TESTCONTAINERS_RYUK_DISABLED = 'true';
    const container = await new PostgreSqlContainer(postgresImage).start();
    client = new pg.Client({ connectionString: container.getConnectionUri() });
    t.after(async () => {
      await client.end();
      await container.stop();
    });
  }
  await client.connect();

  const migrations = new URL('../../prisma/migrations/', import.meta.url);
  const target = '20261225000000_garden_display_ids';
  const readMigration = name => readFile(new URL(`${name}/migration.sql`, migrations), 'utf8');
  const entries = await readdir(migrations, { withFileTypes: true });
  const prior = entries.filter(entry => entry.isDirectory() && entry.name < target).map(entry => entry.name).sort();
  for (const name of prior) await client.query(await readMigration(name));

  const tiedA = '00000000-0000-4000-8000-000000000001';
  const tiedB = '00000000-0000-4000-8000-000000000002';
  const customId = '00000000-0000-4000-8000-000000000003';
  const addedAddressId = '00000000-0000-4000-8000-000000000004';
  const overTenThousandId = '00000000-0000-4000-8000-000000010001';

  await client.query(`
    INSERT INTO "Plot" ("id", "name", "streetAddress", "createdAt", "updatedAt") VALUES
      ($2::uuid, $2::text, NULL, '2024-01-01T00:00:00Z', NOW()),
      ($1::uuid, '440 5th Avenue · ' || $1::text, '440 5th Avenue', '2024-01-01T00:00:00Z', NOW()),
      ($3::uuid, 'Oak Corner', '100 Oak St', '2024-01-02T00:00:00Z', NOW()),
      ($4::uuid, $4::text, '5 Pine St', '2024-01-03T00:00:00Z', NOW())
  `, [tiedA, tiedB, customId, addedAddressId]);

  await client.query(`
    INSERT INTO "Plot" ("name", "createdAt", "updatedAt")
    SELECT 'Bulk ' || g, TIMESTAMP WITH TIME ZONE '2024-02-01T00:00:00Z' + (g || ' seconds')::interval, NOW()
    FROM generate_series(1, 9996) AS g
  `);

  await client.query(`
    INSERT INTO "Plot" ("id", "name", "streetAddress", "createdAt", "updatedAt")
    VALUES ($1::uuid, '10000 Pine St · ' || $1::text, '10000 Pine St', '2025-01-01T00:00:00Z', NOW())
  `, [overTenThousandId]);

  await client.query(await readMigration(target));

  const { rows } = await client.query(
    'SELECT "id", "displayNumber", "name" FROM "Plot" WHERE "id" = ANY($1::uuid[]) ORDER BY "displayNumber" ASC',
    [[tiedA, tiedB, customId, addedAddressId, overTenThousandId]]
  );
  assert.deepEqual(rows, [
    { id: tiedA, displayNumber: 1, name: '440 5th Avenue · PG-0001' },
    { id: tiedB, displayNumber: 2, name: null },
    { id: customId, displayNumber: 3, name: 'Oak Corner' },
    { id: addedAddressId, displayNumber: 4, name: '5 Pine St · PG-0004' },
    { id: overTenThousandId, displayNumber: 10001, name: '10000 Pine St · PG-10001' },
  ]);

  const next = await client.query('INSERT INTO "Plot" ("updatedAt") VALUES (NOW()) RETURNING "displayNumber"');
  assert.equal(next.rows[0].displayNumber, 10002);

  await assert.rejects(client.query('INSERT INTO "Plot" ("displayNumber", "updatedAt") VALUES (0, NOW())'), { code: '23514' });
  await assert.rejects(client.query('INSERT INTO "Plot" ("displayNumber", "updatedAt") VALUES (1, NOW())'), { code: '23505' });
});
