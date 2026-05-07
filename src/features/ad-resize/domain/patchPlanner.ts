import type { ComposerFailureReason } from './composerQuality';

export type ComposerPatchOperation =
  | 'move_layer_inside_canvas'
  | 'hide_layer'
  | 'reduce_layer_scale'
  | 'use_background_fallback';

export interface ComposerPatch {
  op: ComposerPatchOperation;
  layerId?: string;
  reason?: string;
}

export interface ComposerPatchInput {
  failureReasons: Array<ComposerFailureReason | 'optional_text_too_small'>;
  attempt: number;
  affectedLayerIds: string[];
}

const MAX_PATCH_ATTEMPTS = 2;

export const proposeComposerPatches = (input: ComposerPatchInput): ComposerPatch[] => {
  if (input.attempt > MAX_PATCH_ATTEMPTS) {
    return [];
  }

  const patches: ComposerPatch[] = [];
  const primaryLayer = input.affectedLayerIds[0];

  if (input.failureReasons.includes('critical_layer_outside_canvas') && primaryLayer) {
    patches.push({ op: 'move_layer_inside_canvas', layerId: primaryLayer });
  }

  if (input.failureReasons.includes('critical_layer_overlap') && primaryLayer) {
    patches.push({ op: 'reduce_layer_scale', layerId: primaryLayer, reason: 'resolve_critical_overlap' });
  }

  if (input.failureReasons.includes('optional_text_too_small')) {
    const textLayer = input.affectedLayerIds.find((layerId) => layerId !== primaryLayer) ?? primaryLayer;
    patches.push({ op: 'hide_layer', layerId: textLayer, reason: 'insufficient_space_or_readability' });
  }

  if (input.failureReasons.includes('traceability_missing')) {
    patches.push({ op: 'use_background_fallback', reason: 'missing_model_traceability' });
  }

  return patches;
};
