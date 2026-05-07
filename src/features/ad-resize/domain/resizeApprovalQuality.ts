import type { CanvasResizeFormat } from './adFormats';
import type { ComposerQualityStatus } from './composerQuality';

export type ResizeApprovalStatus = 'passed' | 'failed';
export type ResizeApprovalReason =
  | 'composer_quality_failed'
  | 'traceability_missing'
  | 'required_text_missing';
export type ResizeApprovalReviewReason = 'text_simplified_for_tiny_format';

export interface ResizeApprovalQualityInput {
  format: CanvasResizeFormat;
  composerStatus: ComposerQualityStatus;
  expectedTextFragments: string[];
  visibleTextFragments: string[];
  hiddenTextLayerCount: number;
  falRequestIds: string[];
  backgroundFallback?: boolean;
}

export interface ResizeApprovalQualityReport {
  status: ResizeApprovalStatus;
  reasons: ResizeApprovalReason[];
  reviewReasons: ResizeApprovalReviewReason[];
}

export const evaluateResizeApprovalQuality = (
  input: ResizeApprovalQualityInput,
): ResizeApprovalQualityReport => {
  const reasons: ResizeApprovalReason[] = [];
  const reviewReasons: ResizeApprovalReviewReason[] = [];

  if (input.composerStatus !== 'passed') {
    reasons.push('composer_quality_failed');
  }
  if (input.falRequestIds.length === 0 && !input.backgroundFallback) {
    reasons.push('traceability_missing');
  }

  const missingText = input.expectedTextFragments.filter(
    (fragment) => !input.visibleTextFragments.some((visible) => normalize(visible).includes(normalize(fragment))),
  );

  if (missingText.length > 0) {
    if (input.format.allowSimplified && input.hiddenTextLayerCount > 0) {
      reviewReasons.push('text_simplified_for_tiny_format');
    } else {
      reasons.push('required_text_missing');
    }
  }

  return {
    status: reasons.length === 0 ? 'passed' : 'failed',
    reasons,
    reviewReasons,
  };
};

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
