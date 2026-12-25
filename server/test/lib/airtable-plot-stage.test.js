import assert from 'node:assert/strict';
import { test } from 'node:test';

import { planPlotStageMigration, resolveImportedPlotLifecycle } from '#lib/airtable-plot-stage.js';

test('resolutions cannot silently overwrite stages or target nonexistent records', () => {
  assert.throws(() => resolveImportedPlotLifecycle({ airtableId: 'recPlot', stage: 'preparing' }, { recPlot: 'active' }), /conflicts/);
  assert.equal(planPlotStageMigration([], { recTypo: 'active' }).unresolved[0].airtableId, 'recTypo');
});
