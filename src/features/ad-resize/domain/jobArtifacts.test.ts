import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from './adFormats';
import { chooseGenerationPlan } from './generationPlan';
import { buildResizeJobManifest, getJobArtifactPaths, RESIZE_JOB_STATES } from './jobArtifacts';

describe('RESIZE_JOB_STATES', () => {
  it('models the full batch pipeline from queued to review/failure outcomes', () => {
    assert.deepEqual(RESIZE_JOB_STATES, [
      'queued',
      'analyzing',
      'extracting_assets',
      'generating_masters',
      'rendering_outputs',
      'qa',
      'completed',
      'needs_review',
      'failed',
    ]);
  });
});

describe('getJobArtifactPaths', () => {
  it('keeps originals, outputs and metadata under one job prefix', () => {
    const paths = getJobArtifactPaths('resize_001', 'dv360_300x50');

    assert.equal(paths.original, 'resize_001/original/original.jpg');
    assert.equal(paths.output, 'resize_001/outputs/dv360_300x50.png');
    assert.equal(paths.generationPlan, 'resize_001/metadata/generation_plan.json');
    assert.equal(paths.qaReport, 'resize_001/metadata/qa_report.json');
  });
});

describe('buildResizeJobManifest', () => {
  it('creates one planned output per selected target format', () => {
    const formats = ['dv360_300x250', 'dv360_300x50'].map((id) => {
      const format = getAdFormatById(id);
      assert.ok(format);
      return format;
    });
    const plans = formats.map(chooseGenerationPlan);

    const manifest = buildResizeJobManifest({
      jobId: 'resize_001',
      originalName: 'tacos.jpg',
      formats,
      plans,
    });

    assert.equal(manifest.status, 'queued');
    assert.equal(manifest.originalName, 'tacos.jpg');
    assert.equal(manifest.outputs.length, 2);
    assert.equal(manifest.outputs[0].status, 'queued');
    assert.equal(manifest.outputs[1].formatId, 'dv360_300x50');
    assert.equal(manifest.outputs[1].plan.route, 'geminiRatioMaster');
  });
});
