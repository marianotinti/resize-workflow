import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { proposeComposerPatches } from './patchPlanner';

describe('proposeComposerPatches', () => {
  it('returns restricted patches for edge and text failures', () => {
    const patches = proposeComposerPatches({
      failureReasons: ['critical_layer_outside_canvas', 'optional_text_too_small'],
      attempt: 1,
      affectedLayerIds: ['product', 'cta'],
    });

    assert.deepEqual(patches, [
      { op: 'move_layer_inside_canvas', layerId: 'product' },
      { op: 'hide_layer', layerId: 'cta', reason: 'insufficient_space_or_readability' },
    ]);
  });

  it('stops proposing patches after max attempts', () => {
    const patches = proposeComposerPatches({
      failureReasons: ['critical_layer_outside_canvas'],
      attempt: 3,
      affectedLayerIds: ['product'],
    });

    assert.deepEqual(patches, []);
  });
});
