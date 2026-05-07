import { buildAssetExtractionPlan, type AssetRole } from './assetExtractionPlan';
import type { AssetManifest, BoundingBox } from './assetManifest';
import type { UserBoundingBox } from '../../../types/layers';

export type SceneElementRole = AssetRole;
export type SceneElementCriticality = 'critical' | 'optional' | 'background';
export type SceneAllowedOperation =
  | 'crop'
  | 'extend'
  | 'blur'
  | 'inpaint'
  | 'scale'
  | 'move'
  | 'mask_refine'
  | 'reflow'
  | 'resize_font'
  | 'hide_if_allowed';
export type SceneGraphReadinessStatus = 'ready' | 'needs_assisted_assets';

export interface SceneSource {
  width: number;
  height: number;
  imageUrl?: string;
  publicId?: string;
}

export interface SceneElement {
  id: string;
  role: SceneElementRole;
  label: string;
  bbox: BoundingBox;
  sourceUrl?: string;
  text?: string;
  confidence: number;
  detectionStatus: 'detected' | 'placeholder';
  criticality: SceneElementCriticality;
  preserveAspectRatio: boolean;
  allowedOps: SceneAllowedOperation[];
  forbiddenOps: string[];
}

export interface SceneGraphMemory {
  criticalElements: SceneElementRole[];
  optionalElements: SceneElementRole[];
  forbiddenChanges: string[];
}

export interface SceneGraph {
  jobId: string;
  source: SceneSource;
  elements: SceneElement[];
  memory: SceneGraphMemory;
}

export interface SceneGraphReadiness {
  status: SceneGraphReadinessStatus;
  missingCriticalRoles: SceneElementRole[];
}

export interface AssistedSceneGraphInput {
  jobId: string;
  source: SceneSource;
  boxes: UserBoundingBox[];
  assetSources?: Record<string, string>;
}

export const buildSceneGraphFromManifest = (manifest: AssetManifest): SceneGraph => {
  const elements: SceneElement[] = [
    {
      id: 'background',
      role: 'background',
      label: 'Background',
      bbox: sourceSizedBox(manifest),
      sourceUrl: manifest.assets.background.cleanUrl,
      confidence: manifest.assets.background.detectionStatus === 'detected' ? 1 : 0,
      detectionStatus: manifest.assets.background.detectionStatus,
      criticality: 'background',
      preserveAspectRatio: false,
      allowedOps: ['crop', 'extend', 'blur', 'inpaint'],
      forbiddenOps: [],
    },
    {
      id: 'product',
      role: 'product',
      label: 'Product',
      bbox: manifest.assets.product.bbox,
      sourceUrl: manifest.assets.product.alphaUrl,
      confidence: manifest.assets.product.confidence,
      detectionStatus: manifest.assets.product.detectionStatus,
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move', 'mask_refine'],
      forbiddenOps: ['regenerate_product', 'distort_product'],
    },
    {
      id: 'logo',
      role: 'logo',
      label: 'Logo',
      bbox: manifest.assets.logo.bbox,
      sourceUrl: manifest.assets.logo.rasterUrl,
      confidence: manifest.assets.logo.confidence,
      detectionStatus: manifest.assets.logo.detectionStatus,
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move'],
      forbiddenOps: ['regenerate_logo', 'distort_logo'],
    },
    ...manifest.assets.texts.map((text, index): SceneElement => ({
      id: `text_${index + 1}`,
      role: 'text',
      label: index === 0 ? 'Primary text' : 'Text',
      bbox: text.bbox,
      text: text.text,
      confidence: text.confidence,
      detectionStatus: text.detectionStatus,
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move', 'reflow', 'resize_font', 'hide_if_allowed'],
      forbiddenOps: ['alter_text'],
    })),
  ];

  return buildSceneGraph({
    jobId: manifest.jobId,
    source: {
      width: 0,
      height: 0,
      imageUrl: manifest.source.imageUrl,
      publicId: manifest.source.publicId,
    },
    elements,
  });
};

export const buildSceneGraphFromBoxes = (input: AssistedSceneGraphInput): SceneGraph => {
  const extractionPlan = buildAssetExtractionPlan(input.boxes);
  const elements: SceneElement[] = input.boxes.map((box) => {
    const plan = extractionPlan.find((asset) => asset.id === box.id);
    const role = plan?.role ?? 'unknown';
    return {
      id: box.id,
      role,
      label: box.label,
      bbox: bboxFromTuple(box.bbox),
      sourceUrl: input.assetSources?.[box.id],
      confidence: 1,
      detectionStatus: 'detected',
      criticality: getCriticality(role),
      preserveAspectRatio: role !== 'background',
      allowedOps: getAllowedOps(role),
      forbiddenOps: getForbiddenOps(role),
    };
  });

  return buildSceneGraph({
    jobId: input.jobId,
    source: input.source,
    elements: ensureBackground(elements, input.source),
  });
};

export const getSceneGraphReadiness = (sceneGraph: SceneGraph): SceneGraphReadiness => {
  const missingCriticalRoles = (['product', 'logo'] as SceneElementRole[]).filter((role) => {
    const element = sceneGraph.elements.find((candidate) => candidate.role === role);
    return !element || element.detectionStatus === 'placeholder';
  });

  return {
    status: missingCriticalRoles.length > 0 ? 'needs_assisted_assets' : 'ready',
    missingCriticalRoles,
  };
};

const buildSceneGraph = (input: {
  jobId: string;
  source: SceneSource;
  elements: SceneElement[];
}): SceneGraph => ({
  jobId: input.jobId,
  source: input.source,
  elements: input.elements,
  memory: {
    criticalElements: uniqueRoles(input.elements.filter((element) => element.criticality === 'critical')),
    optionalElements: uniqueRoles(input.elements.filter((element) => element.criticality === 'optional')),
    forbiddenChanges: uniqueStrings(input.elements.flatMap((element) => element.forbiddenOps)),
  },
});

const sourceSizedBox = (manifest: AssetManifest): BoundingBox => {
  const fallbackBoxes = [
    manifest.assets.product.bbox,
    manifest.assets.logo.bbox,
    ...manifest.assets.texts.map((text) => text.bbox),
  ];
  const width = Math.max(1, ...fallbackBoxes.map((box) => box.x + box.width));
  const height = Math.max(1, ...fallbackBoxes.map((box) => box.y + box.height));
  return { x: 0, y: 0, width, height };
};

const bboxFromTuple = ([x1, y1, x2, y2]: UserBoundingBox['bbox']): BoundingBox => ({
  x: x1,
  y: y1,
  width: Math.max(1, x2 - x1),
  height: Math.max(1, y2 - y1),
});

const ensureBackground = (elements: SceneElement[], source: SceneSource): SceneElement[] => {
  if (elements.some((element) => element.role === 'background')) {
    return elements;
  }
  return [
    {
      id: 'background',
      role: 'background',
      label: 'Background',
      bbox: { x: 0, y: 0, width: source.width, height: source.height },
      sourceUrl: source.imageUrl,
      confidence: 1,
      detectionStatus: 'detected',
      criticality: 'background',
      preserveAspectRatio: false,
      allowedOps: ['crop', 'extend', 'blur', 'inpaint'],
      forbiddenOps: [],
    },
    ...elements,
  ];
};

const getCriticality = (role: SceneElementRole): SceneElementCriticality => {
  if (role === 'background') {
    return 'background';
  }
  if (role === 'unknown') {
    return 'optional';
  }
  return 'critical';
};

const getAllowedOps = (role: SceneElementRole): SceneAllowedOperation[] => {
  if (role === 'background') {
    return ['crop', 'extend', 'blur', 'inpaint'];
  }
  if (role === 'text') {
    return ['scale', 'move', 'reflow', 'resize_font', 'hide_if_allowed'];
  }
  return ['scale', 'move', 'mask_refine'];
};

const getForbiddenOps = (role: SceneElementRole): string[] => {
  if (role === 'product') {
    return ['regenerate_product', 'distort_product'];
  }
  if (role === 'logo') {
    return ['regenerate_logo', 'distort_logo'];
  }
  if (role === 'text') {
    return ['alter_text'];
  }
  return [];
};

const uniqueRoles = (elements: SceneElement[]): SceneElementRole[] =>
  Array.from(new Set(elements.map((element) => element.role)));

const uniqueStrings = (values: string[]): string[] => Array.from(new Set(values));
