import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildAssetExtractionPlan, classifyAssetRole } from './assetExtractionPlan';

describe('assetExtractionPlan', () => {
  it('classifies product, logo and text labels into preservation roles', () => {
    assert.equal(classifyAssetRole('pack producto principal'), 'product');
    assert.equal(classifyAssetRole('logo marca'), 'logo');
    assert.equal(classifyAssetRole('claim promocional'), 'text');
  });

  it('marks text and logo as raster-preserved assets', () => {
    const plan = buildAssetExtractionPlan([
      { id: '1', label: 'producto', bbox: [0, 0, 100, 100], mode: 'shaped' },
      { id: '2', label: 'logo', bbox: [110, 0, 180, 40], mode: 'shaped' },
      { id: '3', label: 'texto legal', bbox: [0, 120, 200, 150], mode: 'text' },
    ]);

    assert.deepEqual(
      plan.map((asset) => [asset.role, asset.preservation]),
      [
        ['product', 'cutout'],
        ['logo', 'raster'],
        ['text', 'raster'],
      ],
    );
  });
});
