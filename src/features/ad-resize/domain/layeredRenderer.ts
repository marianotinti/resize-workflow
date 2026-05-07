import type { LayerPlacement, LayeredLayoutPlan, PixelRect } from './layoutSolver';

export interface LayeredRenderOutput {
  dataUrl: string;
  width: number;
  height: number;
  buffer?: Uint8Array;
  mimeType?: 'image/png' | 'image/svg+xml';
}

export interface LayeredCanvas {
  width: number;
  height: number;
  drawImage(sourceUrl: string, placement: PixelRect): void | Promise<void>;
  toDataUrl(): string | Promise<string>;
}

export interface LayeredRenderAdapter {
  createCanvas(width: number, height: number): LayeredCanvas;
}

export const renderLayeredOutput = async (
  layout: LayeredLayoutPlan,
  adapter: LayeredRenderAdapter = browserCanvasAdapter,
): Promise<LayeredRenderOutput> => {
  const canvas = adapter.createCanvas(layout.width, layout.height);
  const visibleLayers = layout.layers
    .filter((layer): layer is LayerPlacement & { sourceUrl: string } => layer.visible && hasSource(layer))
    .sort((a, b) => a.zIndex - b.zIndex);

  for (const layer of visibleLayers) {
    await canvas.drawImage(layer.sourceUrl, {
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
    });
  }

  return {
    dataUrl: await canvas.toDataUrl(),
    width: canvas.width,
    height: canvas.height,
  };
};

const hasSource = (layer: LayerPlacement): layer is LayerPlacement & { sourceUrl: string } =>
  typeof layer.sourceUrl === 'string' && layer.sourceUrl.trim().length > 0;

const browserCanvasAdapter: LayeredRenderAdapter = {
  createCanvas(width: number, height: number): LayeredCanvas {
    if (typeof document === 'undefined') {
      throw new Error('Browser canvas renderer requires a DOM document. Inject a render adapter in non-browser contexts.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    return {
      width,
      height,
      drawImage: async (sourceUrl: string, placement: PixelRect) => {
        const image = await loadImage(sourceUrl);
        context.drawImage(image, placement.x, placement.y, placement.width, placement.height);
      },
      toDataUrl: () => canvas.toDataURL('image/png', 1),
    };
  },
};

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load layer image: ${src.slice(0, 80)}`));
    image.src = src;
  });
