import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gardenPreview } from '../src/Components/garden-preview.js';

test('preview notices depend on stage and permission, actions on access and drafts', () => {
  for (const stage of ['active', 'preparing', 'potential', 'paused', 'archived', null]) {
    for (const permissionStatus of [null, 'unknown', 'needed', 'progress', 'not_granted', 'confirmed', 'not_required']) {
      const plot = { stage, permissionStatus };
      const { notice, action } = gardenPreview(plot, true, false);
      const ready = ['confirmed', 'not_required'].includes(permissionStatus);
      if (stage === 'preparing') assert.match(notice, ready ? /finish site preparation/ : /confirm permission/);
      if (stage === 'potential') assert.match(notice, ready ? /review site suitability/ : /need confirmation/);
      if (stage === 'paused') assert.match(notice, /on hold/);
      if (stage === 'archived') assert.match(notice, /history/);
      if (!stage || stage === 'active') assert.equal(notice, undefined);
      assert.equal(action, { active: 'Add an update', preparing: 'Add an update', paused: 'Record an observation' }[stage]);
      assert.equal(gardenPreview(plot, true, true).action, 'Resume update draft');
      assert.equal(gardenPreview(plot, false, true).action, undefined);
    }
  }
});
