import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

import { postgresImage } from '#test/container-images.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, '../../prisma/migrations');
const TARGET_MIGRATION = '20261225000000_garden_display_ids';

async function loadMigrationSql () {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const targetIndex = names.indexOf(TARGET_MIGRATION);
  assert.ok(targetIndex > 0, `Missing migration ${TARGET_MIGRATION}`);
  const read = (name) => fs.readFile(path.join(migrationsDir, name, 'migration.sql'), 'utf8');
  const before = await Promise.all(names.slice(0, targetIndex).map(read));
  const target = await read(TARGET_MIGRATION);
  return { before, target };
}

test('garden display ID migration backfills empty and populated databases accurately', async (t) => {
  const shared = Boolean(process.env.TEST_SHARED_PG_BASE_URL);
  let pgBaseUrl = process.env.TEST_SHARED_PG_BASE_URL;
  let container;
  if (!shared) {
    process.env.TESTCONTAINERS_RYUK_DISABLED = 'true';
    container = await new PostgreSqlContainer(postgresImage).start();
    pgBaseUrl = `postgresql://${container.getUsername()}:${container.getPassword()}@${container.getHost()}:${container.getPort()}`;
  }

  const admin = new pg.Client({ connectionString: `${pgBaseUrl}/postgres` });
  await admin.connect();
  t.after(async () => {
    await admin.end();
    if (container) await container.stop();
  });

  const { before, target } = await loadMigrationSql();

  async function withDatabase (suffix, fn) {
    const dbName = `pg_mig_${suffix}_${process.pid}`;
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}" TEMPLATE template0`);
    const client = new pg.Client({ connectionString: `${pgBaseUrl}/${dbName}` });
    await client.connect();
    try {
      for (const sql of before) await client.query(sql);
      await fn(client);
    } finally {
      await client.end();
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    }
  }

  await t.test('empty database starts sequence at 1 (PG-0001)', async () => {
    await withDatabase('empty', async (client) => {
      await client.query(target);
      const first = await client.query('INSERT INTO "Plot" ("updatedAt") VALUES (NOW()) RETURNING "displayNumber"');
      const second = await client.query('INSERT INTO "Plot" ("updatedAt") VALUES (NOW()) RETURNING "displayNumber"');
      assert.equal(first.rows[0].displayNumber, 1);
      assert.equal(second.rows[0].displayNumber, 2);
    });
  });

  await t.test('populated database orders ties by UUID, rewrites fallback titles, handles 10,000+ rows, and enforces constraints', async () => {
    await withDatabase('populated', async (client) => {
      const tiedA = '00000000-0000-4000-8000-000000000001';
      const tiedB = '00000000-0000-4000-8000-000000000002';
      const customId = '00000000-0000-4000-8000-000000000003';
      const emptyAddrId = '00000000-0000-4000-8000-000000000004';
      const overTenThousandId = '00000000-0000-4000-8000-000000010001';

      // Insert tiedB before tiedA to verify ORDER BY "createdAt" ASC, "id" ASC.
      await client.query(`
        INSERT INTO "Plot" ("id", "name", "streetAddress", "createdAt", "updatedAt") VALUES
          ($2::uuid, $2::text, NULL, '2024-01-01T00:00:00Z', NOW()),
          ($1::uuid, '440 5th Avenue · ' || $1::text, '440 5th Avenue', '2024-01-01T00:00:00Z', NOW()),
          ($3::uuid, 'Oak Corner', '100 Oak St', '2024-01-02T00:00:00Z', NOW()),
          ($4::uuid, $4::text, '', '2024-01-03T00:00:00Z', NOW())
      `, [tiedA, tiedB, customId, emptyAddrId]);

      await client.query(`
        INSERT INTO "Plot" ("name", "createdAt", "updatedAt")
        SELECT 'Bulk ' || g, TIMESTAMP WITH TIME ZONE '2024-02-01T00:00:00Z' + (g || ' seconds')::interval, NOW()
        FROM generate_series(1, 9996) AS g
      `);

      await client.query(`
        INSERT INTO "Plot" ("id", "name", "streetAddress", "createdAt", "updatedAt")
        VALUES ($1::uuid, '10000 Pine St · ' || $1::text, '10000 Pine St', '2025-01-01T00:00:00Z', NOW())
      `, [overTenThousandId]);

      await client.query(target);

      const { rows } = await client.query(
        'SELECT "id", "displayNumber", "name" FROM "Plot" WHERE "id" = ANY($1::uuid[]) ORDER BY "displayNumber" ASC',
        [[tiedA, tiedB, customId, emptyAddrId, overTenThousandId]]
      );
      assert.deepEqual(rows, [
        { id: tiedA, displayNumber: 1, name: '440 5th Avenue · PG-0001' },
        { id: tiedB, displayNumber: 2, name: null },
        { id: customId, displayNumber: 3, name: 'Oak Corner' },
        { id: emptyAddrId, displayNumber: 4, name: null },
        { id: overTenThousandId, displayNumber: 10001, name: '10000 Pine St · PG-10001' },
      ]);

      const next = await client.query('INSERT INTO "Plot" ("updatedAt") VALUES (NOW()) RETURNING "displayNumber"');
      assert.equal(next.rows[0].displayNumber, 10002);

      await assert.rejects(
        () => client.query('INSERT INTO "Plot" ("displayNumber", "updatedAt") VALUES (0, NOW())'),
        /Plot_displayNumber_check/
      );
      await assert.rejects(
        () => client.query('INSERT INTO "Plot" ("displayNumber", "updatedAt") VALUES (-5, NOW())'),
        /Plot_displayNumber_check/
      );
    });
  });
});
