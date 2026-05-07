import type { ApiAspectRatio, CanvasResizeFormat, GenerationStrategy, SafeZone } from './adFormats';
import type { AssetManifest, BoundingBox } from './assetManifest';
import { PROVIDER_CAPABILITIES, type ImageProvider } from './providerCapabilities';

export interface PixelSize {
  width: number;
  height: number;
}

export interface ActiveArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type ProviderModel = 'gpt-image-2' | 'gemini-3.1-flash-image-preview';
export type GenerationRoute = 'gptImageScaledMaster' | 'geminiRatioMaster' | 'geminiExtremeStrip';
export type FinalRenderer = 'sharp';
export type RenderStrategy =
  | 'scaledMasterDownscale'
  | 'middleStripCrop'
  | 'extremeHorizontalExtend'
  | 'layeredExactRecompose';
export type EstimatedCostClass = 'low' | 'medium' | 'high';
export type RendererRatioLadderItem = '1:1' | '21:9' | '4:1' | '8:1' | '1:4' | '1:8' | '9:16';

export interface AspectPreservingPlacementRule {
  preserveAspectRatio: true;
  sourceBox?: BoundingBox;
}

export interface TextPlacementRule {
  gatedByOcrReadability: true;
  sourceTextCount: number;
}

export interface RendererPlanningInput {
  sourcePublicId?: string;
  selectedRatio: RendererRatioLadderItem;
  targetSafeZone: SafeZone;
  productPlacement: AspectPreservingPlacementRule;
  logoPlacement: AspectPreservingPlacementRule;
  textPlacement: TextPlacementRule;
  allowSimplifiedOutput: boolean;
  useStackedHierarchy: boolean;
}

export interface GenerationPlan {
  formatId: string;
  provider: ImageProvider;
  model: ProviderModel;
  route: GenerationRoute;
  strategy: GenerationStrategy;
  renderStrategy: RenderStrategy;
  finalRenderer: FinalRenderer;
  providerAspectRatio: ApiAspectRatio;
  masterSize: PixelSize;
  finalSize: PixelSize;
  activeArea?: ActiveArea;
  requiresRemoteCvAssets: boolean;
  allowSimplified: boolean;
  maxRetries: number;
  estimatedCostClass: EstimatedCostClass;
  retryStrategies: GenerationStrategy[];
  rendererInput: RendererPlanningInput;
}

const OPENAI_RATIO_LIMIT = 3;
const RATIO_LADDER: Array<{ value: RendererRatioLadderItem; ratio: number }> = [
  { value: '1:1', ratio: 1 },
  { value: '21:9', ratio: 21 / 9 },
  { value: '4:1', ratio: 4 },
  { value: '8:1', ratio: 8 },
  { value: '1:4', ratio: 1 / 4 },
  { value: '1:8', ratio: 1 / 8 },
  { value: '9:16', ratio: 9 / 16 },
];

export const getScaledOpenAISize = (target: PixelSize): PixelSize => {
  const capability = PROVIDER_CAPABILITIES.openai;
  const aspectRatio = target.width / target.height;

  if (aspectRatio > OPENAI_RATIO_LIMIT || aspectRatio < 1 / OPENAI_RATIO_LIMIT) {
    throw new Error(`OpenAI custom size does not support aspect ratio ${aspectRatio.toFixed(2)}:1`);
  }

  const minScale = Math.sqrt(capability.minPixels / (target.width * target.height));
  const scaledWidth = Math.ceil((target.width * minScale) / 16) * 16;
  const scaledHeight = Math.ceil((target.height * minScale) / 16) * 16;

  return {
    width: Math.min(scaledWidth, capability.maxSidePx),
    height: Math.min(scaledHeight, capability.maxSidePx),
  };
};

const getGeminiMasterSize = (aspectRatio: ApiAspectRatio): PixelSize => {
  switch (aspectRatio) {
    case '8:1':
      return { width: 2048, height: 256 };
    case '4:1':
      return { width: 2048, height: 512 };
    case '1:8':
      return { width: 256, height: 2048 };
    case '1:4':
      return { width: 512, height: 2048 };
    case '9:16':
      return { width: 1080, height: 1920 };
    case '16:9':
      return { width: 1920, height: 1080 };
    default:
      return { width: 1536, height: 1536 };
  }
};

const chooseProviderAspectRatio = (format: CanvasResizeFormat): ApiAspectRatio => {
  if (format.family === 'ultraWide' || format.family === 'extremeHorizontal') {
    return '8:1';
  }
  if (format.family === 'skyscraper') {
    return format.width / format.height <= 0.25 ? '1:8' : '1:4';
  }
  return format.apiAspectRatio;
};

export const selectClosestRatioLadderItem = (size: PixelSize): RendererRatioLadderItem => {
  const targetRatio = size.width / size.height;
  return RATIO_LADDER.reduce((closest, candidate) => {
    const closestDistance = Math.abs(Math.log(targetRatio / closest.ratio));
    const candidateDistance = Math.abs(Math.log(targetRatio / candidate.ratio));
    return candidateDistance < closestDistance ? candidate : closest;
  }).value;
};

const buildRendererInput = (
  format: CanvasResizeFormat,
  manifest?: AssetManifest,
): RendererPlanningInput => ({
  sourcePublicId: manifest?.source.publicId,
  selectedRatio: selectClosestRatioLadderItem({ width: format.width, height: format.height }),
  targetSafeZone: format.safeZone,
  productPlacement: {
    preserveAspectRatio: true,
    sourceBox: manifest?.assets.product.bbox,
  },
  logoPlacement: {
    preserveAspectRatio: true,
    sourceBox: manifest?.assets.logo.bbox,
  },
  textPlacement: {
    gatedByOcrReadability: true,
    sourceTextCount: manifest?.assets.texts.length ?? 0,
  },
  allowSimplifiedOutput: format.allowSimplified,
  useStackedHierarchy: format.family === 'skyscraper' || format.family === 'vertical',
});

const isAssetManifest = (value: unknown): value is AssetManifest =>
  typeof value === 'object' &&
  value !== null &&
  'source' in value &&
  'assets' in value;

export const chooseGenerationPlan = (format: CanvasResizeFormat, manifestInput?: unknown): GenerationPlan => {
  const finalSize = { width: format.width, height: format.height };
  const ratio = format.width / format.height;
  const isExtreme = ratio > OPENAI_RATIO_LIMIT || ratio < 1 / OPENAI_RATIO_LIMIT;
  const shouldUseMiddleStrip =
    format.preferredStrategies.includes('middleStrip') ||
    format.family === 'extremeHorizontal' ||
    format.family === 'ultraWide';
  const manifest = isAssetManifest(manifestInput) ? manifestInput : undefined;
  const rendererInput = buildRendererInput(format, manifest);

  if (isExtreme || shouldUseMiddleStrip) {
    const providerAspectRatio = chooseProviderAspectRatio(format);
    const isUltraWideBeyondNativeRatio = ratio > 8.5;
    return {
      formatId: format.id,
      provider: 'gemini',
      model: 'gemini-3.1-flash-image-preview',
      route: isUltraWideBeyondNativeRatio ? 'geminiExtremeStrip' : 'geminiRatioMaster',
      strategy: shouldUseMiddleStrip ? 'middleStrip' : 'bannerRescue',
      renderStrategy: isUltraWideBeyondNativeRatio ? 'extremeHorizontalExtend' : 'middleStripCrop',
      finalRenderer: 'sharp',
      providerAspectRatio,
      masterSize: getGeminiMasterSize(providerAspectRatio),
      finalSize,
      activeArea: { top: 33, bottom: 67, left: 4, right: 96 },
      requiresRemoteCvAssets: true,
      allowSimplified: format.allowSimplified,
      maxRetries: format.allowSimplified ? 3 : 2,
      estimatedCostClass: isUltraWideBeyondNativeRatio ? 'medium' : 'low',
      retryStrategies: format.preferredStrategies.filter((strategy) => strategy !== 'middleStrip'),
      rendererInput,
    };
  }

  return {
    formatId: format.id,
    provider: 'openai',
    model: 'gpt-image-2',
    route: 'gptImageScaledMaster',
    strategy: 'scaledMaster',
    renderStrategy: 'scaledMasterDownscale',
    finalRenderer: 'sharp',
    providerAspectRatio: format.apiAspectRatio,
    masterSize: getScaledOpenAISize(finalSize),
    finalSize,
    requiresRemoteCvAssets: true,
    allowSimplified: format.allowSimplified,
    maxRetries: 2,
    estimatedCostClass: 'medium',
    retryStrategies: format.preferredStrategies.filter((strategy) => strategy !== 'scaledMaster'),
    rendererInput,
  };
};
