import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from '../../src/features/ad-resize/domain/adFormats';
import { runComposerJob } from './composerService';

describe('runComposerJob', () => {
  it('produces one output per format with manifest, QA and fal traceability', async () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const result = await runComposerJob(
      {
        jobId: 'job_composer',
        originalName: 'creative.png',
        sourceImageBase64: 'abc123',
        sourceMimeType: 'image/png',
        formats: [format],
        assistedBoxes: [
          { id: 'product_box', label: 'Producto', bbox: [580, 310, 970, 790], mode: 'shaped' },
          { id: 'logo_box', label: 'Logo', bbox: [80, 70, 240, 118], mode: 'shaped' },
        ],
        sourceSize: { width: 1080, height: 1080 },
      },
      {
        uploadSource: async () => 'https://fal.storage/source.png',
        prepareBackground: async () => ({
          imageUrl: 'https://fal.media/background-clean.png',
          falRequestIds: ['req_bg'],
        }),
        render: async (layout) => ({
          dataUrl: 'data:image/png;base64,rendered',
          width: layout.width,
          height: layout.height,
        }),
      },
    );

    assert.equal(result.jobId, 'job_composer');
    assert.equal(result.status, 'completed');
    assert.equal(result.outputs.length, 1);
    assert.equal(result.outputs[0].status, 'passed');
    assert.equal(result.outputs[0].finalImage, 'data:image/png;base64,rendered');
    assert.deepEqual(result.outputs[0].falRequestIds, ['req_bg']);
    assert.equal(result.manifest.outputs[0].formatId, 'dv360_300x250');
  });

  it('marks the job as needs_review when assisted boxes miss critical assets', async () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const result = await runComposerJob(
      {
        jobId: 'job_missing',
        originalName: 'creative.png',
        sourceImageBase64: 'abc123',
        sourceMimeType: 'image/png',
        formats: [format],
        assistedBoxes: [{ id: 'logo_box', label: 'Logo', bbox: [80, 70, 240, 118], mode: 'shaped' }],
        sourceSize: { width: 1080, height: 1080 },
      },
      {
        uploadSource: async () => 'https://fal.storage/source.png',
        prepareBackground: async () => ({ imageUrl: 'https://fal.media/background-clean.png', falRequestIds: ['req_bg'] }),
        render: async (layout) => ({ dataUrl: 'data:image/png;base64,rendered', width: layout.width, height: layout.height }),
      },
    );

    assert.equal(result.status, 'needs_review');
    assert.deepEqual(result.missingCriticalRoles, ['product']);
  });
});
