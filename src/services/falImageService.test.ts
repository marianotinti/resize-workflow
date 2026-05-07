import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from '../features/ad-resize/domain/adFormats';
import {
  buildFalEditPayload,
  extractFalImageUrl,
  runWithTimeout,
  shouldUseFalAsPrimaryProvider,
} from './falImageService';

describe('buildFalEditPayload', () => {
  it('uses GPT Image edit with source image urls and requested master size', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const payload = buildFalEditPayload({
      sourceImageUrl: 'data:image/png;base64,abc123',
      format,
      prompt: 'Preserve Spanish retail copy.',
      imageSize: { width: 1024, height: 1024 },
    });

    assert.equal(payload.endpoint, 'openai/gpt-image-2/edit');
    assert.deepEqual(payload.body.image_urls, ['data:image/png;base64,abc123']);
    assert.deepEqual(payload.body.image_size, { width: 1024, height: 1024 });
    assert.equal(payload.body.output_format, 'png');
    assert.match(payload.body.prompt, /Preserve Spanish retail copy/);
    assert.match(payload.body.prompt, /DV360 300x250/);
  });
});

describe('extractFalImageUrl', () => {
  it('returns the first generated image url from a fal response', () => {
    assert.equal(
      extractFalImageUrl({
        images: [{ url: 'https://fal.media/result.png', width: 1072, height: 1072 }],
      }),
      'https://fal.media/result.png',
    );
  });

  it('throws a useful error when fal returns no image url', () => {
    assert.throws(() => extractFalImageUrl({ images: [] }), /fal.ai returned no image URL/);
  });
});

describe('runWithTimeout', () => {
  it('rejects with a labeled timeout when an operation hangs', async () => {
    await assert.rejects(
      () =>
        runWithTimeout(
          new Promise((resolve) => {
            setTimeout(() => resolve('late'), 30);
          }),
          1,
          'Gemini generation',
        ),
      /Gemini generation timed out after 1ms/,
    );
  });
});

describe('shouldUseFalAsPrimaryProvider', () => {
  it('uses fal.ai first for OpenAI planned formats', () => {
    assert.equal(shouldUseFalAsPrimaryProvider('openai'), true);
    assert.equal(shouldUseFalAsPrimaryProvider('gemini'), false);
  });
});
