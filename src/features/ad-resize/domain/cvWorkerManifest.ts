import {
  buildManifestTraceability,
  type AssetDetectionStatus,
  type AssetManifest,
  type BoundingBox,
  type ManifestTraceability,
} from './assetManifest';

type WorkerBBox = [number, number, number, number];
type WorkerAssetKind = 'product' | 'logo' | 'text' | 'background';

interface CvWorkerAsset extends Record<string, unknown> {
  kind?: WorkerAssetKind;
  type?: WorkerAssetKind;
  bbox?: WorkerBBox;
  confidence?: number;
  text?: string;
  outputs?: {
    alpha_url?: string;
    alphaUrl?: string;
    raster_url?: string;
    rasterUrl?: string;
    clean_url?: string;
    cleanUrl?: string;
  };
  alpha_url?: string;
  alphaUrl?: string;
  raster_url?: string;
  rasterUrl?: string;
  clean_url?: string;
  cleanUrl?: string;
}

export interface CvWorkerExtractAssetsResponse {
  operation?: 'extract_assets' | string;
  job_id?: string;
  jobId?: string;
  status?: string;
  source?: {
    public_id?: string;
    publicId?: string;
    image_url?: string;
    imageUrl?: string;
  };
  assets?: unknown;
  outputs?: {
    manifest_url?: string;
    manifestUrl?: string;
    image_url?: string;
    imageUrl?: string;
    clean_url?: string;
    cleanUrl?: string;
  };
}

export interface BuildAssetManifestFromCvWorkerInput {
  jobId: string;
  campaignId: string;
  sourcePublicId: string;
  sourceImageUrl?: string;
  response: CvWorkerExtractAssetsResponse;
  traceability?: ManifestTraceability;
  isBenchmarkResponse?: boolean;
}

const DEFAULT_TRACEABILITY: ManifestTraceability = {
  modelTier: 'tier1_current_cv',
  benchmarkMethod: 'deterministic_current_cv',
};

const EMPTY_BBOX: BoundingBox = { x: 0, y: 0, width: 1, height: 1 };

export const buildAssetManifestFromCvWorker = (
  input: BuildAssetManifestFromCvWorkerInput,
): AssetManifest => {
  const assets = normalizeAssets(input.response.assets);
  const productAsset = assets.find((asset) => getAssetKind(asset) === 'product');
  const logoAsset = assets.find((asset) => getAssetKind(asset) === 'logo');
  const backgroundAsset = assets.find((asset) => getAssetKind(asset) === 'background');
  const textAssets = assets.filter((asset) => getAssetKind(asset) === 'text');
  const sourceImageUrl = input.response.source?.image_url ?? input.response.source?.imageUrl ?? input.sourceImageUrl;
  const backgroundUrl =
    getCleanUrl(backgroundAsset) ??
    input.response.outputs?.clean_url ??
    input.response.outputs?.cleanUrl ??
    input.response.outputs?.image_url ??
    input.response.outputs?.imageUrl ??
    sourceImageUrl ??
    input.sourcePublicId;

  return {
    jobId: input.response.job_id ?? input.response.jobId ?? input.jobId,
    campaignId: input.campaignId,
    source: {
      publicId: input.response.source?.public_id ?? input.response.source?.publicId ?? input.sourcePublicId,
      ...(sourceImageUrl ? { imageUrl: sourceImageUrl } : {}),
    },
    assets: {
      product: {
        bbox: toManifestBBox(productAsset?.bbox) ?? EMPTY_BBOX,
        alphaUrl: getAlphaUrl(productAsset) ?? placeholderAssetUrl(input.jobId, 'product-alpha.png'),
        confidence: getConfidence(productAsset),
        detectionStatus: getDetectionStatus(productAsset),
      },
      logo: {
        bbox: toManifestBBox(logoAsset?.bbox) ?? EMPTY_BBOX,
        rasterUrl: getRasterUrl(logoAsset) ?? placeholderAssetUrl(input.jobId, 'logo.png'),
        confidence: getConfidence(logoAsset),
        detectionStatus: getDetectionStatus(logoAsset),
      },
      texts: textAssets.map((asset) => ({
        bbox: toManifestBBox(asset.bbox) ?? EMPTY_BBOX,
        text: asset.text ?? '',
        confidence: getConfidence(asset),
        detectionStatus: 'detected',
      })),
      background: {
        cleanUrl: backgroundUrl,
        detectionStatus: getDetectionStatus(backgroundAsset),
      },
    },
    layoutFingerprint: {
      visualCenter: { x: 0.5, y: 0.5 },
      primaryAxis: 'balanced',
      relativeAnchors: [
        {
          asset: textAssets.length > 0 ? 'text' : 'background',
          anchor: 'center',
          point: { x: 0.5, y: 0.5 },
        },
      ],
    },
    traceability: buildManifestTraceability(getTraceability(input)),
  };
};

const getAssetKind = (asset: CvWorkerAsset): WorkerAssetKind | undefined => asset.kind ?? asset.type;

const normalizeAssets = (assets: unknown): CvWorkerAsset[] => {
  if (!Array.isArray(assets)) {
    return [];
  }

  return assets
    .filter(isWorkerAsset)
    .filter((asset) => getAssetKind(asset) !== undefined)
    .filter((asset) => getAssetKind(asset) === 'background' || toManifestBBox(asset.bbox) !== undefined);
};

const isWorkerAsset = (asset: unknown): asset is CvWorkerAsset =>
  typeof asset === 'object' && asset !== null && !Array.isArray(asset);

const toManifestBBox = (bbox: unknown): BoundingBox | undefined => {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isFiniteNumber)) {
    return undefined;
  }

  const [x1, y1, x2, y2] = bbox;
  if (x2 <= x1 || y2 <= y1) {
    return undefined;
  }

  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const getAlphaUrl = (asset: CvWorkerAsset | undefined): string | undefined =>
  asset?.outputs?.alpha_url ?? asset?.outputs?.alphaUrl ?? asset?.alpha_url ?? asset?.alphaUrl;

const getRasterUrl = (asset: CvWorkerAsset | undefined): string | undefined =>
  asset?.outputs?.raster_url ?? asset?.outputs?.rasterUrl ?? asset?.raster_url ?? asset?.rasterUrl;

const getCleanUrl = (asset: CvWorkerAsset | undefined): string | undefined =>
  asset?.outputs?.clean_url ?? asset?.outputs?.cleanUrl ?? asset?.clean_url ?? asset?.cleanUrl;

const getConfidence = (asset: CvWorkerAsset | undefined): number =>
  isFiniteNumber(asset?.confidence) ? asset.confidence : 0;

const getDetectionStatus = (asset: CvWorkerAsset | undefined): AssetDetectionStatus =>
  asset ? 'detected' : 'placeholder';

const getTraceability = (input: BuildAssetManifestFromCvWorkerInput): ManifestTraceability => {
  const traceability = input.traceability ?? DEFAULT_TRACEABILITY;
  if (traceability.modelTier === 'tier2_heavy_cv_benchmark' && !input.isBenchmarkResponse) {
    return DEFAULT_TRACEABILITY;
  }

  return traceability;
};

const placeholderAssetUrl = (jobId: string, filename: string): string => `placeholder://${jobId}/${filename}`;
