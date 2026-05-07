import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { evaluatePngQuality } from './pngQuality';

describe('evaluatePngQuality', () => {
  it('passes exact-size PNGs with visible product and logo alpha coverage', async () => {
    const report = await evaluatePngQuality({
      pngBuffer: await createPng(300, 250),
      expectedSize: { width: 300, height: 250 },
      requiredAssets: [
        { role: 'product', alphaBuffer: await createPng(40, 40), minAreaRatio: 0.01 },
        { role: 'logo', alphaBuffer: await createPng(20, 20), minAreaRatio: 0.001 },
      ],
    });

    assert.equal(report.status, 'passed');
    assert.deepEqual(report.reasons, []);
    assert.equal(report.width, 300);
    assert.equal(report.height, 250);
    assert.equal(report.assetChecks.product.status, 'passed');
    assert.equal(report.assetChecks.logo.status, 'passed');
  });

  it('fails when dimensions mismatch or a required asset has no visible alpha', async () => {
    const report = await evaluatePngQuality({
      pngBuffer: await createPng(301, 250),
      expectedSize: { width: 300, height: 250 },
      requiredAssets: [
        { role: 'product', alphaBuffer: await createTransparentPng(40, 40), minAreaRatio: 0.01 },
      ],
    });

    assert.equal(report.status, 'failed');
    assert.ok(report.reasons.includes('size_mismatch'));
    assert.ok(report.reasons.includes('product_missing'));
  });
});

const createPng = (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

const createTransparentPng = (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
