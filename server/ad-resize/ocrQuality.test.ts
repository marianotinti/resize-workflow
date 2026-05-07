import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluateOcrTextQuality } from './ocrQuality';

describe('evaluateOcrTextQuality', () => {
  it('passes when OCR output contains all expected text fragments after normalization', () => {
    const report = evaluateOcrTextQuality({
      expectedTextFragments: ['Redmi Note 15 Pro', 'Hasta 40% OFF'],
      observedTextFragments: ['redmi note 15 pro', 'HASTA 40% off', 'CTA'],
      allowSimplified: false,
    });

    assert.equal(report.status, 'passed');
    assert.deepEqual(report.missingTextFragments, []);
  });

  it('fails missing required text unless the format explicitly allows simplification', () => {
    const failed = evaluateOcrTextQuality({
      expectedTextFragments: ['Redmi Note 15 Pro', 'Hasta 40% OFF'],
      observedTextFragments: ['Redmi Note 15 Pro'],
      allowSimplified: false,
    });
    const simplified = evaluateOcrTextQuality({
      expectedTextFragments: ['Redmi Note 15 Pro', 'Hasta 40% OFF'],
      observedTextFragments: ['Redmi Note 15 Pro'],
      allowSimplified: true,
    });

    assert.equal(failed.status, 'failed');
    assert.deepEqual(failed.missingTextFragments, ['Hasta 40% OFF']);
    assert.equal(simplified.status, 'passed');
    assert.equal(simplified.reviewReason, 'text_simplified_for_tiny_format');
  });
});
