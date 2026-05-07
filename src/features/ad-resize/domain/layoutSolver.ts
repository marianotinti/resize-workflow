import type { CanvasResizeFormat } from './adFormats';
import type { SceneElement, SceneGraph, SceneElementRole } from './sceneGraph';

export type LayeredLayoutStrategy = 'standard_recompose' | 'horizontal_strip' | 'vertical_stack';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayerPlacement extends PixelRect {
  elementId: string;
  role: SceneElementRole;
  sourceUrl?: string;
  text?: string;
  zIndex: number;
  visible: boolean;
  preserveAspectRatio: boolean;
  reason?: string;
}

export interface LayeredLayoutPlan {
  formatId: string;
  width: number;
  height: number;
  strategy: LayeredLayoutStrategy;
  safeArea: PixelRect;
  layers: LayerPlacement[];
}

const SHORT_TEXT_HEIGHT_THRESHOLD = 90;

export const solveLayeredLayout = (
  format: CanvasResizeFormat,
  sceneGraph: SceneGraph,
): LayeredLayoutPlan => {
  const safeArea = getSafeArea(format);
  const strategy = getLayoutStrategy(format);
  const background = sceneGraph.elements.find((element) => element.role === 'background');
  const layers: LayerPlacement[] = [];

  if (background) {
    layers.push({
      elementId: background.id,
      role: 'background',
      sourceUrl: background.sourceUrl,
      x: 0,
      y: 0,
      width: format.width,
      height: format.height,
      zIndex: 0,
      visible: true,
      preserveAspectRatio: false,
    });
  }

  const logo = sceneGraph.elements.find((element) => element.role === 'logo');
  const product = sceneGraph.elements.find((element) => element.role === 'product');
  const textLayers = sceneGraph.elements.filter((element) => element.role === 'text');

  if (strategy === 'vertical_stack') {
    if (logo) {
      layers.push(placeAtTop(logo, safeArea, 1, 0.22));
    }
    if (product) {
      layers.push(placeCentered(product, safeArea, 2, 0.5, 0.5));
    }
  } else if (strategy === 'horizontal_strip') {
    if (logo) {
      layers.push(placeAtLeft(logo, safeArea, 1, 0.22));
    }
    if (product) {
      layers.push(placeAtRight(product, safeArea, 2, 0.32));
    }
  } else {
    if (logo) {
      layers.push(placeAtTopLeft(logo, safeArea, 1, 0.22));
    }
    if (product) {
      layers.push(placeAtRight(product, safeArea, 2, 0.42));
    }
  }

  textLayers.forEach((element, index) => {
    if (format.height < SHORT_TEXT_HEIGHT_THRESHOLD && element.allowedOps.includes('hide_if_allowed')) {
      layers.push(hiddenLayer(element, index + 3, 'target_height_below_text_threshold'));
      return;
    }

    const placement = strategy === 'vertical_stack'
      ? placeCentered(element, safeArea, index + 3, 0.45, 0.82)
      : placeTextBlock(element, safeArea, index + 3);
    layers.push(placement);
  });

  return {
    formatId: format.id,
    width: format.width,
    height: format.height,
    strategy,
    safeArea,
    layers: layers.sort((a, b) => a.zIndex - b.zIndex),
  };
};

const getLayoutStrategy = (format: CanvasResizeFormat): LayeredLayoutStrategy => {
  const ratio = format.width / format.height;
  if (format.family === 'vertical' || format.family === 'skyscraper' || ratio < 0.8) {
    return 'vertical_stack';
  }
  if (ratio >= 3) {
    return 'horizontal_strip';
  }
  return 'standard_recompose';
};

const getSafeArea = (format: CanvasResizeFormat): PixelRect => ({
  x: Math.round((format.safeZone.left / 100) * format.width),
  y: Math.round((format.safeZone.top / 100) * format.height),
  width: Math.round(((format.safeZone.right - format.safeZone.left) / 100) * format.width),
  height: Math.round(((format.safeZone.bottom - format.safeZone.top) / 100) * format.height),
});

const placeAtTop = (element: SceneElement, safeArea: PixelRect, zIndex: number, maxWidthRatio: number): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * maxWidthRatio, safeArea.height * 0.16);
  return buildPlacement(element, zIndex, safeArea.x + (safeArea.width - size.width) / 2, safeArea.y, size);
};

const placeAtTopLeft = (element: SceneElement, safeArea: PixelRect, zIndex: number, maxWidthRatio: number): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * maxWidthRatio, safeArea.height * 0.18);
  return buildPlacement(element, zIndex, safeArea.x, safeArea.y, size);
};

const placeAtLeft = (element: SceneElement, safeArea: PixelRect, zIndex: number, maxWidthRatio: number): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * maxWidthRatio, safeArea.height * 0.58);
  return buildPlacement(element, zIndex, safeArea.x, safeArea.y + (safeArea.height - size.height) / 2, size);
};

const placeAtRight = (element: SceneElement, safeArea: PixelRect, zIndex: number, maxWidthRatio: number): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * maxWidthRatio, safeArea.height * 0.75);
  return buildPlacement(
    element,
    zIndex,
    safeArea.x + safeArea.width - size.width,
    safeArea.y + (safeArea.height - size.height) / 2,
    size,
  );
};

const placeCentered = (
  element: SceneElement,
  safeArea: PixelRect,
  zIndex: number,
  maxWidthRatio: number,
  yRatio: number,
): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * maxWidthRatio, safeArea.height * 0.45);
  return buildPlacement(
    element,
    zIndex,
    safeArea.x + (safeArea.width - size.width) / 2,
    safeArea.y + safeArea.height * yRatio - size.height / 2,
    size,
  );
};

const placeTextBlock = (element: SceneElement, safeArea: PixelRect, zIndex: number): LayerPlacement => {
  const size = fitInside(element.bbox, safeArea.width * 0.46, safeArea.height * 0.28);
  return buildPlacement(element, zIndex, safeArea.x, safeArea.y + safeArea.height * 0.38, size);
};

const buildPlacement = (
  element: SceneElement,
  zIndex: number,
  x: number,
  y: number,
  size: { width: number; height: number },
): LayerPlacement => ({
  elementId: element.id,
  role: element.role,
  sourceUrl: element.sourceUrl,
  text: element.text,
  x: Math.round(x),
  y: Math.round(y),
  width: size.width,
  height: size.height,
  zIndex,
  visible: true,
  preserveAspectRatio: element.preserveAspectRatio,
});

const hiddenLayer = (element: SceneElement, zIndex: number, reason: string): LayerPlacement => ({
  elementId: element.id,
  role: element.role,
  sourceUrl: element.sourceUrl,
  text: element.text,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  zIndex,
  visible: false,
  preserveAspectRatio: element.preserveAspectRatio,
  reason,
});

const fitInside = (
  source: { width: number; height: number },
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } => {
  const scale = Math.min(maxWidth / source.width, maxHeight / source.height);
  return {
    width: source.width * scale,
    height: source.height * scale,
  };
};
