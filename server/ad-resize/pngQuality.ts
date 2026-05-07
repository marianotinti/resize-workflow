import sharp from 'sharp';

export type PngQualityStatus = 'passed' | 'failed';
export type PngQualityReason =
  | 'size_mismatch'
  | 'product_missing'
  | 'logo_missing'
  | 'product_too_small'
  | 'logo_too_small';
export type RequiredAssetRole = 'product' | 'logo';

export interface RequiredAssetCheckInput {
  role: RequiredAssetRole;
  alphaBuffer: Uint8Array;
  minAreaRatio: number;
}

export interface PngQualityInput {
  pngBuffer: Uint8Array;
  expectedSize: { width: number; height: number };
  requiredAssets: RequiredAssetCheckInput[];
}

export interface AssetQualityCheck {
  status: PngQualityStatus;
  areaRatio: number;
  visiblePixelCount: number;
}

export interface PngQualityReport {
  status: PngQualityStatus;
  reasons: PngQualityReason[];
  width: number;
  height: number;
  assetChecks: Partial<Record<RequiredAssetRole, AssetQualityCheck>>;
}

export const evaluatePngQuality = async (input: PngQualityInput): Promise<PngQualityReport> => {
  const metadata = await sharp(input.pngBuffer).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const canvasArea = Math.max(1, input.expectedSize.width * input.expectedSize.height);
  const reasons: PngQualityReason[] = [];
  const assetChecks: Partial<Record<RequiredAssetRole, AssetQualityCheck>> = {};

  if (width !== input.expectedSize.width || height !== input.expectedSize.height) {
    reasons.push('size_mismatch');
  }

  for (const asset of input.requiredAssets) {
    const visiblePixelCount = await countVisibleAlphaPixels(asset.alphaBuffer);
    const areaRatio = visiblePixelCount / canvasArea;
    const missingReason = `${asset.role}_missing` as PngQualityReason;
    const tooSmallReason = `${asset.role}_too_small` as PngQualityReason;
    const status = visiblePixelCount > 0 && areaRatio >= asset.minAreaRatio ? 'passed' : 'failed';

    assetChecks[asset.role] = { status, areaRatio, visiblePixelCount };
    if (visiblePixelCount === 0) {
      reasons.push(missingReason);
    } else if (areaRatio < asset.minAreaRatio) {
      reasons.push(tooSmallReason);
    }
  }

  return {
    status: reasons.length === 0 ? 'passed' : 'failed',
    reasons,
    width,
    height,
    assetChecks,
  };
};

const countVisibleAlphaPixels = async (buffer: Uint8Array): Promise<number> => {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let index = 3; index < data.length; index += info.channels) {
    if (data[index] > 0) {
      count += 1;
    }
  }
  return count;
};
