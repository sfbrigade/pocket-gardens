import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from '#test/helper.js';

const serverDir = fileURLToPath(new URL('../../', import.meta.url));

test('Airtable CLI commands reject invalid arguments before fetching or writing', async () => {
  const reject = (script, args, message) => assert.rejects(
    promisify(execFile)(process.execPath, [script, ...args], { cwd: serverDir }),
    (error) => {
      assert.match(error.stderr, message);
      assert.doesNotMatch(error.stderr, /Fetching|Fetched|Failed to fetch/);
      return true;
    }
  );
  const importer = 'bin/airtable-import.js';
  const photos = 'bin/migrate-plot-photos.js';
  await Promise.all([
    reject(importer, ['--dryrun'], /ERR_PARSE_ARGS_UNKNOWN_OPTION/),
    reject(photos, ['unexpected'], /ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL/),
    reject(importer, ['--tables=, '], /at least one table/),
    reject(importer, ['--tables=Plots,Pltos'], /Unknown Airtable table: Pltos/),
    reject(importer, ['--tables=Plots', '--tables=People'], /only be specified once/),
    reject(importer, ['--plot-stage-resolutions='], /requires a file path/),
    reject(importer, ['--plot-stage-resolutions=a', '--plot-stage-resolutions=b'], /only be specified once/),
    reject(photos, ['--limit=1', '--limit=10000'], /only be specified once/),
    ...['0', '1.5', '9007199254740992'].map(value => reject(photos, [`--limit=${value}`], /positive safe integer/)),
  ]);
});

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
    cwd: serverDir,
    env: { ...process.env, AIRTABLE_API_KEY: 'test', AIRTABLE_BASE_ID: 'test', TEST_TABLES: JSON.stringify(tables), ...env },
  });
  const importTables = (tables, args = [], env) => runCli('bin/airtable-import.js', tables, [
    `--tables=${Object.keys(tables).join(',')}`, ...args,
  ], env);
  const record = (id, fields = {}) => ({ id, createdTime: '2024-12-05T00:00:00.000Z', fields });

  await t.test('photo migration honors dry-run, force and the per-table limit', async () => {
    const tables = {
      Plots: [record('recPlotAlpha')],
      Plants: [record('recPlantAlpha')],
      'Maintenance Records': [record('recMaintenanceAlpha')],
    };
    const photo = await app.prisma.plotPhoto.create({
      data: { plot: { connect: { airtableId: 'recPlotAlpha' } }, file: 'existing.jpg' },
    });
    const args = ['--dry-run', '--limit=1'];
    const skipped = await runCli('bin/migrate-plot-photos.js', tables, args);
    assert.equal(JSON.parse(skipped.stdout).photos.Plot.skipped, 1);
    const forced = await runCli('bin/migrate-plot-photos.js', tables, [...args, '--force']);
    const { photos } = JSON.parse(forced.stdout);
    for (const label of ['Plot', 'Plant', 'MaintenanceRecord']) {
      assert.equal(photos[label].processed, 1);
      assert.equal(photos[label].cleared, 1);
    }
    assert.deepEqual(await app.prisma.plotPhoto.findUnique({ where: { id: photo.id } }), photo);
  });

  await t.test('membership imports deduplicate, preserve unresolved links and prune resolved sets', async () => {
    const plot = record('recGarden', { Neighborhood: ['recN'], 'Assigned Volunteer/s': ['recA', 'recA', 'recB'] });
    const tables = {
      Neighborhoods: [record('recN', { 'Zip Codes': ['recZip'] })],
      'Zip Codes': [record('recZip', { 'Local Volunteers': ['recA'] })],
      People: [record('recA'), record('recB'), record('recC')],
      Plots: [plot],
    };
    const assignments = async () => {
      const rows = await app.prisma.plotAssignedVolunteer.findMany({
        where: { plot: { airtableId: plot.id } }, select: { person: { select: { airtableId: true } } },
      });
      return rows.map(({ person }) => person.airtableId).sort();
    };
    await importTables(tables);
    assert.deepEqual(await assignments(), ['recA', 'recB']);
    assert.equal(await app.prisma.neighborhoodZipCode.count(), 1);
    assert.equal(await app.prisma.personZipCode.count({
      where: {
        person: { airtableId: 'recA' }, zipCode: { airtableId: 'recZip' },
      }
    }), 1);
    assert.equal(await app.prisma.plotNeighborhood.count(), 1);

    plot.fields['Assigned Volunteer/s'] = ['recC', 'recUnknown', 'invalid'];
    const dry = await importTables(tables, ['--dry-run'], { DATABASE_URL: '' });
    assert.equal(JSON.parse(dry.stdout).counts.unresolvedLinks, 2);
    assert.deepEqual(await assignments(), ['recA', 'recB']);
    plot.fields['Assigned Volunteer/s'] = ['recC', 'invalid'];
    const partial = await importTables(tables);
    assert.deepEqual(JSON.parse(partial.stdout).unresolvedLinks, [
      { from: 'Plots', fromId: plot.id, field: 'Assigned Volunteer/s', toId: 'invalid' },
    ]);
    assert.deepEqual(await assignments(), ['recA', 'recB', 'recC']);

    plot.fields['Assigned Volunteer/s'] = ['recC'];
    await importTables(tables);
    assert.deepEqual(await assignments(), ['recC']);
    plot.fields['Assigned Volunteer/s'] = 'recA';
    await assert.rejects(importTables(tables), { code: 1, stdout: /Expected an array of links/ });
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
    const tables = {
      Plots: [
        record('recNewKnown', { Status: 'Planted' }),
        record('recUnknown', { Status: 'Residents Declined' }),
      ]
    };
    for (const args of [[], ['--dry-run']]) {
      await assert.rejects(importTables(tables, args), (error) => {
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
    const newPlot = record('recNewKnown', { Status: 'Planted' });
    newPlot.fields["Seth's Notes"] = 'Review the plants and replant where needed.';
    const tables = { Plots: [record('recPlotBeta', { Status: 'Not Yet Planted' }), newPlot] };
    await importTables(tables, ['--dry-run']);
    assert.equal(await app.prisma.plot.count({ where: { airtableId: 'recNewKnown' } }), 0);
    await importTables(tables);
    await importTables(tables);
    assert.equal((await app.prisma.plot.findUnique({ where: { airtableId: 'recPlotBeta' } })).stage, 'preparing');
    const imported = (await app.inject('/api/plots/recNewKnown')).json();
    assert.equal(imported.stage, 'active');
    assert.equal(imported.gardenCareNote, newPlot.fields["Seth's Notes"]);
    assert.equal(await app.prisma.plot.count(), 4);
  });

  await t.test('explicit declined resolution writes permission and preserves the source planting date', async () => {
    const resolutions = path.join(directory, 'resolutions.json');
    await fs.writeFile(resolutions, JSON.stringify({ recDeclinedSynthetic: 'paused' }));
    const row = record('recDeclinedSynthetic', { Status: 'Residents Declined' });
    row.fields['Original Plant Date'] = '2024-12-05';
    const args = [`--plot-stage-resolutions=${resolutions}`];
    await importTables({ Plots: [row] }, ['--dry-run', ...args]);
    assert.equal(await app.prisma.plot.count({ where: { airtableId: row.id } }), 0);
    await importTables({ Plots: [row] }, args);
    const saved = await app.prisma.plot.findUnique({ where: { airtableId: row.id } });
    assert.equal(saved.stage, 'paused');
    assert.equal(saved.permissionStatus, 'not_granted');
    assert.equal(saved.originalPlantDate.toISOString(), '2024-12-05T00:00:00.000Z');
  });

  await t.test('people import normalizes legacy Name-only and partial name fields', async () => {
    const expected = {
      recImportFull: ['Jane', 'Doe'],
      recImportNameTwo: ['Community', 'Volunteer'],
      recImportNameOne: ['Madonna', null],
      recImportNameMulti: ['Mary', 'Jane Watson'],
      recImportPartialFirst: ['Sam', 'Gardener'],
      recImportBlank: [null, null],
    };
    await importTables({
      People: [
        record('recImportFull', { 'First Name': ' Jane ', 'Last Name': ' Doe ', Name: 'Other Name' }),
        record('recImportNameTwo', { Name: 'Community Volunteer' }),
        record('recImportNameOne', { Name: 'Madonna' }),
        record('recImportNameMulti', { Name: '  Mary   Jane   Watson ' }),
        record('recImportPartialFirst', { 'First Name': 'Sam', Name: 'Sam Gardener' }),
        record('recImportBlank', { 'First Name': ' ', 'Last Name': '', Name: '   ' }),
      ]
    });

    const imported = await app.prisma.person.findMany({
      where: { airtableId: { in: Object.keys(expected) } },
    });
    assert.deepEqual(
      Object.fromEntries(imported.map(({ airtableId, firstName, lastName }) => [airtableId, [firstName, lastName]])),
      expected
    );
  });
});
