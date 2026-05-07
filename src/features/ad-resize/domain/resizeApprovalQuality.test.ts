import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from './adFormats';
import { evaluateResizeApprovalQuality } from './resizeApprovalQuality';

describe('evaluateResizeApprovalQuality', () => {
  it('passes when dimensions, critical assets, text policy and traceability are satisfied', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const report = evaluateResizeApprovalQuality({
      format,
      composerStatus: 'passed',
      expectedTextFragments: ['Xiaomi Redmi Note', 'Envio gratis'],
      visibleTextFragments: ['Xiaomi Redmi Note', 'Envio gratis'],
      hiddenTextLayerCount: 0,
      falRequestIds: ['deterministic_cover_crop'],
    });

    assert.equal(report.status, 'passed');
    assert.deepEqual(report.reasons, []);
  });

  it('allows explicit text simplification on tiny formats while keeping product and logo approval', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const report = evaluateResizeApprovalQuality({
      format,
      composerStatus: 'passed',
      expectedTextFragments: ['Xiaomi Redmi Note', 'Envio gratis'],
      visibleTextFragments: [],
      hiddenTextLayerCount: 2,
      falRequestIds: ['deterministic_outpaint_extend'],
    });

    assert.equal(report.status, 'passed');
    assert.deepEqual(report.reviewReasons, ['text_simplified_for_tiny_format']);
  });

  it('fails when text is missing on non-simplified formats', () => {
    const format = getAdFormatById('meta_1080x1080');
    assert.ok(format);

    const report = evaluateResizeApprovalQuality({
      format,
      composerStatus: 'passed',
      expectedTextFragments: ['Xiaomi Redmi Note'],
      visibleTextFragments: [],
      hiddenTextLayerCount: 1,
      falRequestIds: ['deterministic_cover_crop'],
    });

    assert.equal(report.status, 'failed');
    assert.equal(report.reasons.includes('required_text_missing'), true);
  });
});
