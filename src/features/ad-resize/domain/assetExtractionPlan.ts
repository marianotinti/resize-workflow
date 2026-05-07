import type { UserBoundingBox } from '../../../types/layers';

export type AssetRole = 'product' | 'logo' | 'text' | 'background' | 'unknown';
export type AssetPreservation = 'cutout' | 'raster' | 'ocrFallback' | 'inpaint';

export interface PlannedAsset {
  id: string;
  label: string;
  bbox: UserBoundingBox['bbox'];
  role: AssetRole;
  preservation: AssetPreservation;
}

const PRODUCT_TERMS = ['producto', 'product', 'pack', 'bottle', 'item', 'sku'];
const LOGO_TERMS = ['logo', 'marca', 'brand', 'lockup'];
const TEXT_TERMS = ['texto', 'text', 'claim', 'copy', 'legal', 'cta', 'precio', 'price', 'promo'];
const BACKGROUND_TERMS = ['fondo', 'background', 'bg'];

export const classifyAssetRole = (label: string): AssetRole => {
  const normalized = label.toLowerCase();

  if (PRODUCT_TERMS.some((term) => normalized.includes(term))) {
    return 'product';
  }
  if (LOGO_TERMS.some((term) => normalized.includes(term))) {
    return 'logo';
  }
  if (TEXT_TERMS.some((term) => normalized.includes(term))) {
    return 'text';
  }
  if (BACKGROUND_TERMS.some((term) => normalized.includes(term))) {
    return 'background';
  }

  return 'unknown';
};

const getPreservationForRole = (role: AssetRole, mode: UserBoundingBox['mode']): AssetPreservation => {
  if (role === 'text') {
    return 'raster';
  }
  if (role === 'logo') {
    return 'raster';
  }
  if (role === 'background') {
    return 'inpaint';
  }
  if (mode === 'text') {
    return 'ocrFallback';
  }
  return 'cutout';
};

export const buildAssetExtractionPlan = (boxes: UserBoundingBox[]): PlannedAsset[] =>
  boxes.map((box) => {
    const role = classifyAssetRole(box.label);
    return {
      id: box.id,
      label: box.label,
      bbox: box.bbox,
      role,
      preservation: getPreservationForRole(role, box.mode),
    };
  });
