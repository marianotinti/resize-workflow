import { buildAssetExtractionPlan, type AssetRole } from '../../src/features/ad-resize/domain/assetExtractionPlan';
import type { UserBoundingBox } from '../../src/types/layers';
import type { ArtifactStore, ReadableArtifactRef } from './artifactStore';
import sharp from 'sharp';

export interface AssistedAsset {
  id: string;
  label: string;
  role: AssetRole;
  sourceUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  preserveAspectRatio: boolean;
  artifact?: ReadableArtifactRef;
  text?: string;
}

export interface ExtractAssistedAssetsInput {
  jobId?: string;
  sourceDataUrl: string;
  sourceSize: { width: number; height: number };
  boxes: UserBoundingBox[];
  artifactStore?: ArtifactStore;
}

export const extractAssistedAssets = async (input: ExtractAssistedAssetsInput): Promise<AssistedAsset[]> => {
  const plans = buildAssetExtractionPlan(input.boxes);

  return Promise.all(plans
    .filter((plan) => plan.role !== 'unknown' && plan.role !== 'background')
    .map(async (plan): Promise<AssistedAsset> => {
      const [x1, y1, x2, y2] = plan.bbox;
      const crop = normalizeCrop({ x1, y1, x2, y2 }, input.sourceSize);
      const buffer = await cropPngBuffer(input.sourceDataUrl, crop);
      const artifact = input.artifactStore
        ? await input.artifactStore.putImageBuffer({
          jobId: input.jobId ?? 'composer-assets',
          fileName: `${plan.id}.png`,
          contentType: 'image/png',
          buffer,
        })
        : undefined;

      return {
        id: plan.id,
        label: plan.label,
        role: plan.role,
        sourceUrl: artifact?.readUrl ?? `data:image/png;base64,${buffer.toString('base64')}`,
        x: crop.left,
        y: crop.top,
        width: crop.width,
        height: crop.height,
        preserveAspectRatio: plan.role !== 'background',
        ...(artifact ? { artifact } : {}),
        ...(plan.role === 'text' ? { text: plan.label } : {}),
      };
    }));
};

const cropPngBuffer = async (
  sourceDataUrl: string,
  crop: { left: number; top: number; width: number; height: number },
): Promise<Buffer> => sharp(decodeImageDataUrl(sourceDataUrl), { limitInputPixels: false })
  .extract(crop)
  .png()
  .toBuffer();

const normalizeCrop = (
  bbox: { x1: number; y1: number; x2: number; y2: number },
  sourceSize: { width: number; height: number },
): { left: number; top: number; width: number; height: number } => {
  const left = Math.max(0, Math.floor(bbox.x1));
  const top = Math.max(0, Math.floor(bbox.y1));
  const right = Math.min(sourceSize.width, Math.ceil(bbox.x2));
  const bottom = Math.min(sourceSize.height, Math.ceil(bbox.y2));

  if (right <= left || bottom <= top) {
    throw new Error(`Invalid assisted asset bbox outside source image: [${bbox.x1}, ${bbox.y1}, ${bbox.x2}, ${bbox.y2}]`);
  }

  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
};

const decodeImageDataUrl = (dataUrl: string): Buffer => {
  const match = dataUrl.match(/^data:image\/(?:png|jpeg|jpg);base64,(.+)$/);
  if (!match) {
    throw new Error('sourceDataUrl must be a PNG or JPEG data URL for assisted asset extraction.');
  }

  return Buffer.from(match[1], 'base64');
};
