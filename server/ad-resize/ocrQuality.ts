export type OcrQualityStatus = 'passed' | 'failed';
export type OcrReviewReason = 'text_simplified_for_tiny_format';

export interface OcrTextQualityInput {
  expectedTextFragments: string[];
  observedTextFragments: string[];
  allowSimplified: boolean;
}

export interface OcrTextQualityReport {
  status: OcrQualityStatus;
  missingTextFragments: string[];
  reviewReason?: OcrReviewReason;
}

export const evaluateOcrTextQuality = (input: OcrTextQualityInput): OcrTextQualityReport => {
  const observed = input.observedTextFragments.map(normalizeText).join(' ');
  const missingTextFragments = input.expectedTextFragments.filter((fragment) => !observed.includes(normalizeText(fragment)));

  if (missingTextFragments.length === 0) {
    return { status: 'passed', missingTextFragments: [] };
  }

  return {
    status: input.allowSimplified ? 'passed' : 'failed',
    missingTextFragments,
    ...(input.allowSimplified ? { reviewReason: 'text_simplified_for_tiny_format' } : {}),
  };
};

export const normalizeText = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{Letter}\p{Number}%]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
