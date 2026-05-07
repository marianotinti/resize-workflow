import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from './adFormats';
import { buildSmokeBenchmarkPlan } from './benchmarkPlan';

describe('buildSmokeBenchmarkPlan', () => {
  it('uses 3 real JPG slots and the full critical format set', () => {
    const plan = buildSmokeBenchmarkPlan();

    assert.equal(plan.sourceImageCount, 3);
    assert.deepEqual(plan.criticalFormatIds, [
      'web_1280x100',
      'web_918x100',
      'dv360_300x50',
      'dv360_728x90',
      'dv360_160x600',
      'dv360_120x600',
      'dv360_300x250',
      'meta_1080x1080',
      'meta_1080x1920',
      'web_360x156',
    ]);
    assert.equal(plan.minimumPassingScore, 4);
    assert.equal(plan.targetPassRate, 0.75);
  });

  it('plans every critical format across the benchmark methods', () => {
    const plan = buildSmokeBenchmarkPlan();

    assert.deepEqual(plan.methods, [
      'cloudinary_baseline',
      'deterministic_current_cv',
      'deterministic_heavy_cv',
    ]);
    assert.equal(plan.totalExpectedOutputs, 90);
  });

  it('sets QA pass-rate thresholds for benchmark review', () => {
    const plan = buildSmokeBenchmarkPlan();

    assert.deepEqual(plan.passRateThresholds, {
      extremeHorizontalMvp: 0.55,
      standardSocial: 0.75,
      exactDimensionsRequired: true,
      exactDimensionsPassRate: 1,
    });
  });

  it('only references critical format IDs registered in the ad format registry', () => {
    const plan = buildSmokeBenchmarkPlan();

    const missingFormatIds = plan.criticalFormatIds.filter((id) => getAdFormatById(id) === undefined);

    assert.deepEqual(missingFormatIds, []);
  });
});
