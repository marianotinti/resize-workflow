import type { LayeredRenderOutput } from '../../src/features/ad-resize/domain/layeredRenderer';
import type { LayeredLayoutPlan } from '../../src/features/ad-resize/domain/layoutSolver';
import { encodeSvgDataUrl, escapeXml } from './dataUrl';

export const renderLayeredSvgOutput = async (layout: LayeredLayoutPlan): Promise<LayeredRenderOutput> => {
  const imageNodes = layout.layers
    .filter((layer) => layer.visible && typeof layer.sourceUrl === 'string' && layer.sourceUrl.trim().length > 0)
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((layer) =>
      [
        `<image href="${escapeXml(layer.sourceUrl ?? '')}"`,
        `x="${Math.round(layer.x)}" y="${Math.round(layer.y)}"`,
        `width="${Math.max(1, Math.round(layer.width))}" height="${Math.max(1, Math.round(layer.height))}"`,
        `preserveAspectRatio="${layer.preserveAspectRatio ? 'xMidYMid meet' : 'none'}"/>`,
      ].join(' '),
    )
    .join('');
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">`,
    `<rect width="${layout.width}" height="${layout.height}" fill="#f4f4f4"/>`,
    imageNodes,
    '</svg>',
  ].join('');

  return {
    dataUrl: encodeSvgDataUrl(svg),
    width: layout.width,
    height: layout.height,
  };
};
