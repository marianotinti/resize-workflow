import { FAL_MODEL_ENDPOINTS, type FalModelEndpoint } from '../../../../server/ad-resize/falClient';
import type { CanvasResizeFormat } from './adFormats';
import type { SceneGraph } from './sceneGraph';

export type BackgroundStrategyKind =
  | 'cover_crop'
  | 'contain_blur_pad'
  | 'outpaint_extend'
  | 'remove_text_then_extend';

export interface BackgroundStrategy {
  kind: BackgroundStrategyKind;
  fallbackKind: BackgroundStrategyKind;
  primaryFalEndpoint?: FalModelEndpoint;
  protectedElementIds: string[];
  targetWidth: number;
  targetHeight: number;
}

export interface BackgroundFalInput {
  endpoint: FalModelEndpoint;
  input: Record<string, unknown>;
}

const EXTREME_RATIO = 4;

export const chooseBackgroundStrategy = (
  format: CanvasResizeFormat,
  sceneGraph: SceneGraph,
): BackgroundStrategy => {
  const ratio = format.width / format.height;
  const isExtreme = ratio >= EXTREME_RATIO || ratio <= 1 / EXTREME_RATIO;
  const hasText = sceneGraph.elements.some((element) => element.role === 'text' && element.detectionStatus === 'detected');
  const protectedElementIds = sceneGraph.elements
    .filter((element) => element.criticality === 'critical' && element.role !== 'background')
    .map((element) => element.id);

  if (hasText) {
    return {
      kind: 'remove_text_then_extend',
      fallbackKind: isExtreme ? 'contain_blur_pad' : 'cover_crop',
      primaryFalEndpoint: FAL_MODEL_ENDPOINTS.textRemoval,
      protectedElementIds,
      targetWidth: format.width,
      targetHeight: format.height,
    };
  }

  if (isExtreme) {
    return {
      kind: 'outpaint_extend',
      fallbackKind: 'contain_blur_pad',
      primaryFalEndpoint: FAL_MODEL_ENDPOINTS.gptImageEdit,
      protectedElementIds,
      targetWidth: format.width,
      targetHeight: format.height,
    };
  }

  return {
    kind: 'cover_crop',
    fallbackKind: 'contain_blur_pad',
    protectedElementIds,
    targetWidth: format.width,
    targetHeight: format.height,
  };
};

export const buildBackgroundFalInput = (
  strategy: BackgroundStrategy,
  sourceImageUrl: string,
  maskImageUrl?: string,
): BackgroundFalInput => {
  if (strategy.kind === 'remove_text_then_extend') {
    return {
      endpoint: FAL_MODEL_ENDPOINTS.textRemoval,
      input: {
        image_url: sourceImageUrl,
        output_format: 'png',
      },
    };
  }

  if (strategy.kind === 'outpaint_extend') {
    return {
      endpoint: FAL_MODEL_ENDPOINTS.gptImageEdit,
      input: {
        image_urls: [sourceImageUrl],
        ...(maskImageUrl ? { mask_image_url: maskImageUrl } : {}),
        image_size: 'auto',
        output_format: 'png',
        quality: 'low',
        num_images: 1,
        prompt: [
          `Extend the background to support a ${strategy.targetWidth}x${strategy.targetHeight} advertising canvas.`,
          'Do not modify, invent, redraw, or distort product, logo, text, price, CTA, or legal content.',
          'Only fill or extend background pixels behind protected masks.',
        ].join(' '),
      },
    };
  }

  throw new Error(`Background strategy ${strategy.kind} does not require a fal.ai model input.`);
};
