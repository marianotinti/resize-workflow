import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { XIAOMI_RESIZE_FIXTURE } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { extractAssistedAssets } from './assistedAssetExtractor';

describe('extractAssistedAssets', () => {
  it('turns assisted boxes into real PNG data-url assets with role traceability', async () => {
    const sourceDataUrl = await createPngDataUrl(
      XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      XIAOMI_RESIZE_FIXTURE.sourceSize.height,
    );
    const assets = await extractAssistedAssets({
      sourceDataUrl,
      sourceSize: XIAOMI_RESIZE_FIXTURE.sourceSize,
      boxes: XIAOMI_RESIZE_FIXTURE.assistedBoxes,
    });

    const product = assets.find((asset) => asset.role === 'product');
    const logo = assets.find((asset) => asset.role === 'logo');
    const textAssets = assets.filter((asset) => asset.role === 'text');

    assert.ok(product);
    assert.ok(logo);
    assert.equal(textAssets.length, 5);
    assert.equal(product.width, 596);
    assert.equal(product.height, 402);
    assert.match(product.sourceUrl, /^data:image\/png;base64,/);
    assert.deepEqual(await readPngSize(product.sourceUrl), { width: 596, height: 402 });
    assert.equal(logo.preserveAspectRatio, true);
  });

  it('uploads extracted PNG assets through an artifact store when provided', async () => {
    const uploads: Array<{ jobId: string; fileName: string; contentType: string; size: number }> = [];
    const sourceDataUrl = await createPngDataUrl(
      XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      XIAOMI_RESIZE_FIXTURE.sourceSize.height,
    );

    const assets = await extractAssistedAssets({
      jobId: 'xiaomi-approval',
      sourceDataUrl,
      sourceSize: XIAOMI_RESIZE_FIXTURE.sourceSize,
      boxes: [XIAOMI_RESIZE_FIXTURE.assistedBoxes[0]],
      artifactStore: {
        putImageBuffer: async (input) => {
          uploads.push({
            jobId: input.jobId,
            fileName: input.fileName,
            contentType: input.contentType,
            size: input.buffer.byteLength,
          });
          return {
            bucket: 'resize-artifacts',
            key: `jobs/${input.jobId}/${input.fileName}`,
            s3Uri: `s3://resize-artifacts/jobs/${input.jobId}/${input.fileName}`,
            contentType: input.contentType,
            readUrl: `https://signed.example/jobs/${input.jobId}/${input.fileName}`,
          };
        },
        createReadUrl: async () => {
          throw new Error('not used');
        },
        createWriteUrl: async () => {
          throw new Error('not used');
        },
      },
    });

    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].jobId, 'xiaomi-approval');
    assert.equal(uploads[0].fileName, 'xiaomi_product.png');
    assert.equal(uploads[0].contentType, 'image/png');
    assert.equal(uploads[0].size > 0, true);
    assert.equal(assets[0].sourceUrl, 'https://signed.example/jobs/xiaomi-approval/xiaomi_product.png');
    assert.equal(assets[0].artifact?.s3Uri, 's3://resize-artifacts/jobs/xiaomi-approval/xiaomi_product.png');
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

const readPngSize = async (dataUrl: string): Promise<{ width: number; height: number }> => {
  const buffer = Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
  const metadata = await sharp(buffer).metadata();
  return { width: metadata.width ?? 0, height: metadata.height ?? 0 };
};
