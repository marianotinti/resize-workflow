import sharp from 'sharp';

import type { LayeredRenderOutput } from '../../src/features/ad-resize/domain/layeredRenderer';
import type { LayeredLayoutPlan } from '../../src/features/ad-resize/domain/layoutSolver';

export const renderLayeredPngOutput = async (layout: LayeredLayoutPlan): Promise<LayeredRenderOutput> => {
  const composites = await Promise.all(
    layout.layers
      .filter((layer) => layer.visible && typeof layer.sourceUrl === 'string' && layer.sourceUrl.trim().length > 0)
      .sort((a, b) => a.zIndex - b.zIndex)
      .map(async (layer) => ({
        input: await renderLayerSource({
          sourceUrl: layer.sourceUrl ?? '',
          width: Math.max(1, Math.round(layer.width)),
          height: Math.max(1, Math.round(layer.height)),
          preserveAspectRatio: layer.preserveAspectRatio,
        }),
        left: Math.round(layer.x),
        top: Math.round(layer.y),
      })),
  );

  const buffer = await sharp({
    create: {
      width: layout.width,
      height: layout.height,
      channels: 4,
      background: '#f4f4f4',
    },
  })
    .composite(composites)
    .png()
    .toBuffer();

  return {
    dataUrl: `data:image/png;base64,${buffer.toString('base64')}`,
    width: layout.width,
    height: layout.height,
    buffer,
    mimeType: 'image/png',
  };
};

const renderLayerSource = async (input: {
  sourceUrl: string;
  width: number;
  height: number;
  preserveAspectRatio: boolean;
}): Promise<Buffer> => {
  const source = decodeImageSource(input.sourceUrl);
  const fit = input.preserveAspectRatio ? 'contain' : 'fill';

  return sharp(source, { limitInputPixels: false })
    .resize(input.width, input.height, {
      fit,
      withoutEnlargement: false,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
};

const decodeImageSource = (sourceUrl: string): Buffer => {
  const match = sourceUrl.match(/^data:image\/(?:png|jpeg|jpg|svg\+xml);base64,(.+)$/);
  if (!match) {
    throw new Error(`Unsupported render source. Expected image data URL, received: ${sourceUrl.slice(0, 48)}`);
  }

  return Buffer.from(match[1], 'base64');
};
