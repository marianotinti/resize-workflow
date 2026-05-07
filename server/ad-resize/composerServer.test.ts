import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { XIAOMI_RESIZE_FIXTURE } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { handleComposerGenerateRequest } from './composerServer';

describe('handleComposerGenerateRequest', () => {
  it('runs composer generation for a valid request body', async () => {
    const sourceImageBase64 = await createPngBase64(
      XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      XIAOMI_RESIZE_FIXTURE.sourceSize.height,
    );
    const response = await handleComposerGenerateRequest({
      sourceImageBase64,
      sourceMimeType: XIAOMI_RESIZE_FIXTURE.sourceMimeType,
      originalName: XIAOMI_RESIZE_FIXTURE.originalName,
      formats: [XIAOMI_RESIZE_FIXTURE.formats[0]],
      assistedBoxes: XIAOMI_RESIZE_FIXTURE.assistedBoxes,
      sourceSize: XIAOMI_RESIZE_FIXTURE.sourceSize,
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.status, 'completed');
    assert.equal(response.body.outputs.length, 1);
    assert.equal(response.body.outputs[0].formatId, XIAOMI_RESIZE_FIXTURE.formats[0].id);
    assert.equal(response.body.outputs[0].finalImageFormat, 'png');
    assert.match(response.body.outputs[0].finalImage, /^data:image\/png;base64,/);
    assert.equal(response.body.outputs[0].backgroundFallback, true);
    assert.deepEqual(response.body.outputs[0].falRequestIds, []);
  });

  it('rejects invalid composer payloads before running generation', async () => {
    const response = await handleComposerGenerateRequest({ sourceImageBase64: '' });

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error.code, 'invalid_composer_request');
  });
});

const createPngBase64 = async (width: number, height: number): Promise<string> => {
  const buffer = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: '#ffffff',
    },
  })
    .png()
    .toBuffer();
  return buffer.toString('base64');
};
