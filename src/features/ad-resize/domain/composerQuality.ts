import type { SceneElementRole } from './sceneGraph';
import type { LayeredLayoutPlan, LayerPlacement } from './layoutSolver';

export type ComposerQualityStatus = 'passed' | 'failed';
export type ComposerFailureReason =
  | 'size_mismatch'
  | 'critical_layer_missing'
  | 'critical_layer_outside_canvas'
  | 'critical_layer_overlap'
  | 'traceability_missing';

export interface ComposerTraceability {
  jobId?: string;
  falRequestIds?: string[];
  backgroundFallback?: boolean;
}

export interface ComposerQualityInput {
  layout: LayeredLayoutPlan;
  actualSize: { width: number; height: number };
  requiredRoles: SceneElementRole[];
  traceability?: ComposerTraceability;
}

export interface ComposerQualityReport {
  status: ComposerQualityStatus;
  failureReasons: ComposerFailureReason[];
  affectedLayerIds: string[];
}

export const evaluateComposerQuality = (input: ComposerQualityInput): ComposerQualityReport => {
  const failureReasons: ComposerFailureReason[] = [];
  const affectedLayerIds: string[] = [];

  if (input.actualSize.width !== input.layout.width || input.actualSize.height !== input.layout.height) {
    failureReasons.push('size_mismatch');
  }

  const criticalLayers = input.requiredRoles
    .map((role) => input.layout.layers.find((layer) => layer.role === role))
    .filter((layer): layer is LayerPlacement => layer !== undefined);

  for (const role of input.requiredRoles) {
    const layer = input.layout.layers.find((candidate) => candidate.role === role);
    if (!layer || !layer.visible) {
      pushUnique(failureReasons, 'critical_layer_missing');
      if (layer) {
        pushUnique(affectedLayerIds, layer.elementId);
      }
      continue;
    }
    if (!isInsideCanvas(layer, input.layout.width, input.layout.height)) {
      pushUnique(failureReasons, 'critical_layer_outside_canvas');
      pushUnique(affectedLayerIds, layer.elementId);
    }
  }

  if (hasCriticalOverlap(criticalLayers.filter((layer) => layer.visible))) {
    failureReasons.push('critical_layer_overlap');
  }

  if (
    !input.traceability?.jobId ||
    ((!input.traceability.falRequestIds || input.traceability.falRequestIds.length === 0) && !input.traceability.backgroundFallback)
  ) {
    failureReasons.push('traceability_missing');
  }

  return {
    status: failureReasons.length === 0 ? 'passed' : 'failed',
    failureReasons,
    affectedLayerIds,
  };
};

const isInsideCanvas = (layer: LayerPlacement, width: number, height: number): boolean =>
  layer.x >= 0 &&
  layer.y >= 0 &&
  layer.x + layer.width <= width &&
  layer.y + layer.height <= height;

const hasCriticalOverlap = (layers: LayerPlacement[]): boolean => {
  for (let i = 0; i < layers.length; i += 1) {
    for (let j = i + 1; j < layers.length; j += 1) {
      if (overlaps(layers[i], layers[j])) {
        return true;
      }
    }
  }
  return false;
};

const overlaps = (a: LayerPlacement, b: LayerPlacement): boolean =>
  a.x < b.x + b.width &&
  a.x + a.width > b.x &&
  a.y < b.y + b.height &&
  a.y + a.height > b.y;

const pushUnique = <T>(items: T[], item: T): void => {
  if (!items.includes(item)) {
    items.push(item);
  }
};
