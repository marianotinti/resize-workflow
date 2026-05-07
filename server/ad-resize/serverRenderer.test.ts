import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { renderLayeredSvgOutput } from './serverRenderer';
import { renderLayeredPngOutput } from './pngRenderer';

describe('renderLayeredSvgOutput', () => {
  it('renders an exact-size image data url from layered placements', async () => {
    const output = await renderLayeredSvgOutput({
      formatId: 'dv360_300x250',
      width: 300,
      height: 250,
      strategy: 'standard_recompose',
      safeArea: { x: 18, y: 20, width: 264, height: 210 },
      layers: [
        {
          elementId: 'background',
          role: 'background',
          sourceUrl: 'data:image/png;base64,bg',
          x: 0,
          y: 0,
          width: 300,
          height: 250,
          zIndex: 0,
          visible: true,
          preserveAspectRatio: false,
        },
      ],
    });

    assert.equal(output.width, 300);
    assert.equal(output.height, 250);
    assert.match(output.dataUrl, /^data:image\/svg\+xml;base64,/);
  });
});

describe('renderLayeredPngOutput', () => {
  it('renders an exact-size PNG buffer and data url from layered placements', async () => {
    const layerSourceUrl = await createPngDataUrl(1, 1);
    const output = await renderLayeredPngOutput({
      formatId: 'dv360_300x250',
      width: 300,
      height: 250,
      strategy: 'standard_recompose',
      safeArea: { x: 18, y: 20, width: 264, height: 210 },
      layers: [
        {
          elementId: 'background',
          role: 'background',
          sourceUrl: layerSourceUrl,
          x: 0,
          y: 0,
          width: 300,
          height: 250,
          zIndex: 0,
          visible: true,
          preserveAspectRatio: false,
        },
      ],
    });

    assert.equal(output.width, 300);
    assert.equal(output.height, 250);
    assert.equal(output.mimeType, 'image/png');
    assert.ok(output.buffer);
    assert.match(output.dataUrl, /^data:image\/png;base64,/);
    assert.deepEqual(readPngSize(output.buffer), { width: 300, height: 250 });
  });
});

const createPngDataUrl = async (width: number, height: number): Promise<string> => {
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
  return `data:image/png;base64,${buffer.toString('base64')}`;
};

const readPngSize = (buffer: Buffer): { width: number; height: number } => {
  assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
};
