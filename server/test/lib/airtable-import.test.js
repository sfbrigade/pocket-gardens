import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from '#test/helper.js';

test('Airtable import and photo migration commands', async (t) => {
  const app = await build(t);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plot-import-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const mockFetch = path.join(directory, 'fetch.mjs');
  await fs.writeFile(mockFetch, `
    globalThis.fetch = async (url) => {
      if (new URL(url).hostname !== 'api.airtable.com') throw new Error('Unexpected outbound request');
      const table = decodeURIComponent(new URL(url).pathname.split('/').at(-1));
      const records = JSON.parse(process.env.TEST_TABLES)[table];
      if (!records) return new Response('Missing table', { status: 503 });
      return Response.json({ records });
    };
  `);
  const runCli = (script, tables, args, env = {}) => promisify(execFile)(process.execPath, [
    '--import', mockFetch, script, ...args,
  ], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...process.env, AIRTABLE_API_KEY: 'test', AIRTABLE_BASE_ID: 'test', TEST_TABLES: JSON.stringify(tables), ...env },
  });
  const importTables = (tables, args = [], env) => runCli('bin/airtable-import.js', tables, [
    `--tables=${Object.keys(tables).join(',')}`, ...args,
  ], env);
  const run = (records, args, table = 'Plots') => importTables({ [table]: records }, args);
  const record = (id, status) => ({ id, createdTime: '2024-12-05T00:00:00.000Z', fields: { Status: status } });

  await t.test('invalid arguments fail before fetching or writing', async () => {
    const reject = (script, arg, message) => assert.rejects(runCli(script, {}, [arg]), (error) => {
      assert.match(error.stderr, message);
      assert.doesNotMatch(error.stderr, /Fetching|Fetched|Failed to fetch/);
      return true;
    });
    for (const script of ['bin/airtable-import.js', 'bin/migrate-plot-photos.js']) {
      await reject(script, '--dryrun', /Unknown option/);
      await reject(script, 'unexpected', /Unexpected argument/);
    }
    await reject('bin/airtable-import.js', '--tables=, ', /at least one table/);
    for (const value of ['', '0', '-1', '1.5', 'abc', '9007199254740992']) {
      await reject('bin/migrate-plot-photos.js', `--limit=${value}`, /positive safe integer/);
    }
  });

  await t.test('photo migration honors dry-run, force and the per-table limit', async () => {
    const tables = {
      Plots: [record('recPlotAlpha')],
      Plants: [record('recPlantAlpha')],
      'Maintenance Records': [record('recMaintenanceAlpha')],
    };
    const { stdout } = await runCli('bin/migrate-plot-photos.js', tables, ['--dry-run', '--limit=1', '--force']);
    const report = JSON.parse(stdout);
    assert.equal(report.dryRun, true);
    assert.equal(report.force, true);
    assert.equal(report.limit, 1);
    for (const result of Object.values(report.photos)) assert.equal(result.processed, 1);
  });

  await t.test('membership imports deduplicate, preserve unresolved links and prune resolved sets', async () => {
    const row = (id, fields = {}) => ({ id, fields, createdTime: '2024-12-05T00:00:00.000Z' });
    const plot = row('recGarden', { Neighborhood: ['recN'], 'Assigned Volunteer/s': ['recA', 'recA', 'recB'] });
    const tables = {
      Neighborhoods: [row('recN', { 'Zip Codes': ['recZip'] })],
      'Zip Codes': [row('recZip', { 'Local Volunteers': ['recA'] })],
      People: [row('recA'), row('recB'), row('recC')],
      Plots: [plot],
    };
    const assignments = async () => {
      const rows = await app.prisma.plotAssignedVolunteer.findMany({
        where: { plot: { airtableId: plot.id } }, select: { person: { select: { airtableId: true } } },
      });
      return rows.map(({ person }) => person.airtableId).sort();
    };
    await importTables(tables);
    await importTables(tables);
    assert.deepEqual(await assignments(), ['recA', 'recB']);
    assert.equal(await app.prisma.neighborhoodZipCode.count(), 1);
    assert.equal(await app.prisma.personZipCode.count(), 1);
    assert.equal(await app.prisma.plotNeighborhood.count(), 1);

    plot.fields['Assigned Volunteer/s'] = ['recC', 'recUnknown'];
    const dry = await importTables(tables, ['--dry-run'], { DATABASE_URL: '' });
    assert.equal(JSON.parse(dry.stdout).counts.unresolvedLinks, 1);
    assert.deepEqual(await assignments(), ['recA', 'recB']);
    const partial = await importTables(tables);
    assert.equal(JSON.parse(partial.stdout).unresolvedLinks[0].toId, 'recUnknown');
    assert.deepEqual(await assignments(), ['recA', 'recB', 'recC']);

    plot.fields['Assigned Volunteer/s'] = ['recC'];
    await importTables(tables);
    assert.deepEqual(await assignments(), ['recC']);
    plot.fields['Assigned Volunteer/s'] = [];
    await importTables({ Plots: [plot] });
    await assert.rejects(importTables({ Plots: [plot], People: null }), /Failed to fetch People/);
    assert.deepEqual(await assignments(), ['recC']);
    await importTables(tables);
    assert.deepEqual(await assignments(), []);
  });

  await t.test('both modes reject an unresolved batch without inserting even its valid records', async () => {
    const before = await app.prisma.plot.count();
    for (const args of [[], ['--dry-run']]) {
      await assert.rejects(run([record('recNewKnown', 'Planted'), record('recUnknown', 'Residents Declined')], args), (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stdout, /recUnknown/);
        assert.match(error.stdout, /Choose an explicit stage/);
        return true;
      });
      assert.equal(await app.prisma.plot.count(), before);
    }
  });

  await t.test('write and repeated import preserve canonical stages while mapping new plots', async () => {
    await app.prisma.plot.update({ where: { airtableId: 'recPlotBeta' }, data: { stage: 'preparing' } });
    const newPlot = record('recNewKnown', 'Planted');
    newPlot.fields["Seth's Notes"] = 'Review the plants and replant where needed.';
    const records = [record('recPlotBeta', 'Not Yet Planted'), newPlot];
    await run(records, ['--dry-run']);
    assert.equal(await app.prisma.plot.count({ where: { airtableId: 'recNewKnown' } }), 0);
    await run(records);
    await run(records);
    assert.equal((await app.prisma.plot.findUnique({ where: { airtableId: 'recPlotBeta' } })).stage, 'preparing');
    const imported = (await app.inject('/api/plots/recNewKnown')).json();
    assert.equal(imported.stage, 'active');
    assert.equal(imported.gardenCareNote, newPlot.fields["Seth's Notes"]);
    assert.equal(await app.prisma.plot.count(), 4);
  });

  await t.test('explicit declined resolution writes permission and preserves the source planting date', async () => {
    const resolutions = path.join(directory, 'resolutions.json');
    await fs.writeFile(resolutions, JSON.stringify({ recDeclinedSynthetic: 'paused' }));
    const row = record('recDeclinedSynthetic', 'Residents Declined');
    row.fields['Original Plant Date'] = '2024-12-05';
    const args = [`--plot-stage-resolutions=${resolutions}`];
    await run([row], ['--dry-run', ...args]);
    assert.equal(await app.prisma.plot.count({ where: { airtableId: row.id } }), 0);
    await run([row], args);
    const saved = await app.prisma.plot.findUnique({ where: { airtableId: row.id } });
    assert.equal(saved.stage, 'paused');
    assert.equal(saved.permissionStatus, 'not_granted');
    assert.equal(saved.originalPlantDate.toISOString(), '2024-12-05T00:00:00.000Z');
  });

  await t.test('people import normalizes legacy Name-only and partial name fields', async () => {
    const personRecord = (id, fields) => ({ id, createdTime: '2024-12-05T00:00:00.000Z', fields });
    const expected = {
      recImportFull: ['Jane', 'Doe'],
      recImportNameTwo: ['Community', 'Volunteer'],
      recImportNameOne: ['Madonna', null],
      recImportNameMulti: ['Mary', 'Jane Watson'],
      recImportPartialFirst: ['Sam', 'Gardener'],
      recImportBlank: [null, null],
    };
    await run([
      personRecord('recImportFull', { 'First Name': ' Jane ', 'Last Name': ' Doe ', Name: 'Other Name' }),
      personRecord('recImportNameTwo', { Name: 'Community Volunteer' }),
      personRecord('recImportNameOne', { Name: 'Madonna' }),
      personRecord('recImportNameMulti', { Name: '  Mary   Jane   Watson ' }),
      personRecord('recImportPartialFirst', { 'First Name': 'Sam', Name: 'Sam Gardener' }),
      personRecord('recImportBlank', { 'First Name': ' ', 'Last Name': '', Name: '   ' }),
    ], [], 'People');

    const imported = await app.prisma.person.findMany({
      where: { airtableId: { in: Object.keys(expected) } },
    });
    assert.deepEqual(
      Object.fromEntries(imported.map(({ airtableId, firstName, lastName }) => [airtableId, [firstName, lastName]])),
      expected
    );
  });
});
