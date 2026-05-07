export interface DetectedElement {
  label: string;
  // Pixel-space bbox on the source image: [xMin, yMin, xMax, yMax]
  bbox: [number, number, number, number];
}

export type SegmentationMode = 'shaped' | 'text';

export interface UserBoundingBox {
  id: string;
  label: string;
  // Pixel-space bbox on the source image: [xMin, yMin, xMax, yMax]
  bbox: [number, number, number, number];
  // Optional pixel-space polygon path for lasso selections
  path?: { x: number; y: number }[];
  // shaped → BiRefNet matting. text → inpainting diff cutout.
  mode: SegmentationMode;
}

export interface SegmentedLayer {
  id: string;
  label: string;
  role?: 'product' | 'logo' | 'text' | 'background' | 'unknown';
  preservation?: 'cutout' | 'raster' | 'ocrFallback' | 'inpaint';
  // Cropped layer as transparent PNG (data URL), already trimmed to its bbox.
  imageDataUrl: string;
  // Position of the layer's top-left in the original image coordinate space.
  x: number;
  y: number;
  // Natural pixel size of the cropped PNG.
  width: number;
  height: number;
  // Initial transform — mutated as the user drags/resizes/rotates.
  transform: {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
  };
  // Stack order; higher = on top.
  zIndex: number;
  visible: boolean;
}

export interface SegmentationResult {
  // Original image as data URL (used as the bottom backdrop layer).
  sourceImageDataUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  layers: SegmentedLayer[];
}
