export type ModelTier =
  | 'tier0_cloudinary_renderer'
  | 'tier1_current_cv'
  | 'tier2_heavy_cv_benchmark'
  | 'tier3_opt_in_enhancement';

export type BenchmarkMethod =
  | 'cloudinary_baseline'
  | 'deterministic_current_cv'
  | 'deterministic_heavy_cv';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export type LayoutPrimaryAxis = 'horizontal' | 'vertical' | 'balanced';
export type RelativeAnchorAsset = 'product' | 'logo' | 'text' | 'background';
export type RelativeAnchorPosition =
  | 'top'
  | 'right'
  | 'bottom'
  | 'left'
  | 'center';
export type AssetDetectionStatus = 'detected' | 'placeholder';

export interface ManifestTraceability {
  modelTier: ModelTier;
  benchmarkMethod: BenchmarkMethod;
}

export interface SourceManifest {
  publicId: string;
  imageUrl?: string;
}

export interface ProductAssetManifest {
  bbox: BoundingBox;
  alphaUrl: string;
  confidence: number;
  detectionStatus: AssetDetectionStatus;
}

export interface LogoAssetManifest {
  bbox: BoundingBox;
  rasterUrl: string;
  confidence: number;
  detectionStatus: AssetDetectionStatus;
}

export interface TextAssetManifest {
  bbox: BoundingBox;
  text: string;
  confidence: number;
  detectionStatus: AssetDetectionStatus;
}

export interface BackgroundAssetManifest {
  cleanUrl: string;
  detectionStatus: AssetDetectionStatus;
}

export interface AssetManifestAssets {
  product: ProductAssetManifest;
  logo: LogoAssetManifest;
  texts: TextAssetManifest[];
  background: BackgroundAssetManifest;
}

export interface RelativeAnchor {
  asset: RelativeAnchorAsset;
  anchor: RelativeAnchorPosition;
  point: Point;
}

export interface LayoutFingerprint {
  visualCenter: Point;
  primaryAxis: LayoutPrimaryAxis;
  relativeAnchors: RelativeAnchor[];
}

export interface AssetManifest {
  jobId: string;
  campaignId: string;
  source: SourceManifest;
  assets: AssetManifestAssets;
  layoutFingerprint: LayoutFingerprint;
  traceability: ManifestTraceability;
}

export const buildManifestTraceability = (
  traceability: ManifestTraceability,
): ManifestTraceability => ({
  modelTier: traceability.modelTier,
  benchmarkMethod: traceability.benchmarkMethod,
});

export const hasMinimumAssetTraceability = (manifest: AssetManifest): boolean =>
  hasText(manifest.jobId) &&
  hasText(manifest.campaignId) &&
  hasText(manifest.source.publicId) &&
  hasText(manifest.assets.product.alphaUrl) &&
  hasText(manifest.assets.logo.rasterUrl) &&
  hasText(manifest.assets.background.cleanUrl) &&
  manifest.layoutFingerprint.relativeAnchors.length > 0 &&
  hasText(manifest.traceability.modelTier) &&
  hasText(manifest.traceability.benchmarkMethod);

export const hasDetectedAssetEvidence = (manifest: AssetManifest): boolean =>
  manifest.assets.product.detectionStatus === 'detected' ||
  manifest.assets.logo.detectionStatus === 'detected' ||
  manifest.assets.background.detectionStatus === 'detected' ||
  manifest.assets.texts.some((text) => text.detectionStatus === 'detected');

const hasText = (value: string): boolean => value.trim().length > 0;
