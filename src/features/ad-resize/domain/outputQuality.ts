import type { BenchmarkMethod, ModelTier } from './assetManifest';
import type { AdFormatFamily, CanvasResizeFormat, GenerationStrategy } from './adFormats';
import type { ImageProvider } from './providerCapabilities';
import type { PixelSize } from './generationPlan';

export type QualityStatus = 'passed' | 'failed';
export type QualityMeasurementStatus = QualityStatus | 'not_measured';
export type BenchmarkRateStatus = QualityStatus | 'not_applicable';
export type QualityCategoryId =
  | 'exactDimensions'
  | 'ocrPreservation'
  | 'productVisibility'
  | 'logoVisibility'
  | 'traceability';
export type FailureReason =
  | 'size_mismatch'
  | 'product_too_small'
  | 'logo_too_small'
  | 'text_missing'
  | 'low_visual_similarity'
  | 'ai_qa_failed'
  | 'traceability_missing';

export interface QualityTraceabilityInput {
  sourcePublicId?: string;
  modelTier?: ModelTier;
  benchmarkMethod?: BenchmarkMethod;
  qaReferenceId?: string;
}

export interface DeterministicQualityInput {
  format: CanvasResizeFormat;
  actualSize: PixelSize;
  productAreaRatio?: number;
  logoAreaRatio?: number;
  expectedText?: string;
  hasOcrText?: boolean;
  visualSimilarityScore?: number;
  aiQaStatus?: 'passed' | 'failed';
  traceability?: QualityTraceabilityInput;
  retryCount: number;
}

export interface QualityScores {
  sizeExact: number;
  productVisible: number;
  logoVisible: number;
  textPresent: number;
  visualSimilarity: number;
}

export interface QualityCategoryCheck {
  id: QualityCategoryId;
  status: QualityMeasurementStatus;
  score: number;
  threshold: number;
}

export type QualityCategoryChecks = Record<QualityCategoryId, QualityCategoryCheck>;

export interface QualityReport {
  status: QualityStatus;
  scores: QualityScores;
  categories: QualityCategoryChecks;
  failureReasons: FailureReason[];
  retryCount: number;
  formatFamily: AdFormatFamily;
  actualSize: PixelSize;
}

export interface OutputMetadata {
  originalName: string;
  formatId: string;
  provider: ImageProvider;
  strategy: GenerationStrategy;
  masterSize: PixelSize;
  finalSize: PixelSize;
  qaScores: QualityScores;
  status: QualityStatus;
  retryCount: number;
  failureReasons: FailureReason[];
}

export interface BenchmarkQualityRate {
  total: number;
  passed: number;
  passRate: number;
  threshold: number;
  meetsThreshold: boolean;
  status: BenchmarkRateStatus;
}

export interface BenchmarkQualitySummary {
  buckets: {
    extremeHorizontal: BenchmarkQualityRate;
    standardSocial: BenchmarkQualityRate;
  };
  categories: Record<QualityCategoryId, BenchmarkQualityRate>;
  failedThresholds: string[];
}

const BENCHMARK_THRESHOLDS = {
  extremeHorizontal: 0.55,
  standardSocial: 0.75,
  exactDimensions: 1,
  defaultCategory: 0,
} as const;

export const evaluateDeterministicQuality = (input: DeterministicQualityInput): QualityReport => {
  const failureReasons: FailureReason[] = [];
  const productAreaRatio = input.productAreaRatio;
  const logoAreaRatio = input.logoAreaRatio;
  const visualSimilarityScore = input.visualSimilarityScore;
  const hasOcrText = input.hasOcrText;
  const isExactSize =
    input.actualSize.width === input.format.width && input.actualSize.height === input.format.height;
  const expectsOcrText = Boolean(input.expectedText?.trim());
  const hasRequiredTraceability = hasTraceability(input.traceability);

  if (!isExactSize) {
    failureReasons.push('size_mismatch');
  }
  if (productAreaRatio !== undefined && productAreaRatio < input.format.minProductArea) {
    failureReasons.push('product_too_small');
  }
  if (logoAreaRatio !== undefined && logoAreaRatio < input.format.minLogoArea) {
    failureReasons.push('logo_too_small');
  }
  if ((expectsOcrText && hasOcrText !== true) || hasOcrText === false) {
    failureReasons.push('text_missing');
  }
  if (visualSimilarityScore !== undefined && visualSimilarityScore < 0.65) {
    failureReasons.push('low_visual_similarity');
  }
  if (input.aiQaStatus === 'failed') {
    failureReasons.push('ai_qa_failed');
  }
  if (!hasRequiredTraceability) {
    failureReasons.push('traceability_missing');
  }

  const categories: QualityCategoryChecks = {
    exactDimensions: buildCategoryCheck('exactDimensions', isExactSize ? 1 : 0, 1),
    ocrPreservation: expectsOcrText || hasOcrText !== undefined
      ? buildCategoryCheck('ocrPreservation', hasOcrText ? 1 : 0, 1)
      : buildUnmeasuredCategoryCheck('ocrPreservation'),
    productVisibility: productAreaRatio === undefined
      ? buildUnmeasuredCategoryCheck('productVisibility')
      : buildCategoryCheck(
          'productVisibility',
          productAreaRatio >= input.format.minProductArea ? 1 : 0,
          1,
        ),
    logoVisibility: logoAreaRatio === undefined
      ? buildUnmeasuredCategoryCheck('logoVisibility')
      : buildCategoryCheck(
          'logoVisibility',
          logoAreaRatio >= input.format.minLogoArea ? 1 : 0,
          1,
        ),
    traceability: buildCategoryCheck(
      'traceability',
      hasRequiredTraceability ? 1 : 0,
      1,
    ),
  };

  return {
    status: failureReasons.length === 0 ? 'passed' : 'failed',
    scores: {
      sizeExact: isExactSize ? 1 : 0,
      productVisible: productAreaRatio ?? -1,
      logoVisible: logoAreaRatio ?? -1,
      textPresent: hasOcrText === undefined ? -1 : hasOcrText ? 1 : 0,
      visualSimilarity: visualSimilarityScore ?? -1,
    },
    categories,
    failureReasons,
    retryCount: input.retryCount,
    formatFamily: input.format.family,
    actualSize: input.actualSize,
  };
};

export const createOutputMetadata = (input: {
  originalName: string;
  format: CanvasResizeFormat;
  provider: ImageProvider;
  strategy: GenerationStrategy;
  masterSize: PixelSize;
  actualSize?: PixelSize;
  qualityReport: QualityReport;
}): OutputMetadata => ({
  originalName: input.originalName,
  formatId: input.format.id,
  provider: input.provider,
  strategy: input.strategy,
  masterSize: input.masterSize,
  finalSize: input.actualSize ?? input.qualityReport.actualSize,
  qaScores: input.qualityReport.scores,
  status: input.qualityReport.status,
  retryCount: input.qualityReport.retryCount,
  failureReasons: input.qualityReport.failureReasons,
});

export const summarizeBenchmarkQuality = (reports: QualityReport[]): BenchmarkQualitySummary => {
  const buckets = {
    extremeHorizontal: buildRate(
      reports.filter((report) => isExtremeHorizontalFamily(report.formatFamily)),
      (report) => report.status === 'passed',
      BENCHMARK_THRESHOLDS.extremeHorizontal,
    ),
    standardSocial: buildRate(
      reports.filter((report) => isStandardSocialFamily(report.formatFamily)),
      (report) => report.status === 'passed',
      BENCHMARK_THRESHOLDS.standardSocial,
    ),
  };

  const categories = {
    exactDimensions: buildCategoryRate(reports, 'exactDimensions', BENCHMARK_THRESHOLDS.exactDimensions),
    ocrPreservation: buildCategoryRate(reports, 'ocrPreservation', BENCHMARK_THRESHOLDS.defaultCategory),
    productVisibility: buildCategoryRate(reports, 'productVisibility', BENCHMARK_THRESHOLDS.defaultCategory),
    logoVisibility: buildCategoryRate(reports, 'logoVisibility', BENCHMARK_THRESHOLDS.defaultCategory),
    traceability: buildCategoryRate(reports, 'traceability', BENCHMARK_THRESHOLDS.defaultCategory),
  };

  return {
    buckets,
    categories,
    failedThresholds: [
      ...Object.entries(buckets)
        .filter(([, rate]) => !rate.meetsThreshold)
        .map(([id]) => id),
      ...Object.entries(categories)
        .filter(([, rate]) => !rate.meetsThreshold)
        .map(([id]) => id),
    ],
  };
};

const buildCategoryCheck = (
  id: QualityCategoryId,
  score: number,
  threshold: number,
): QualityCategoryCheck => ({
  id,
  status: score >= threshold ? 'passed' : 'failed',
  score,
  threshold,
});

const buildUnmeasuredCategoryCheck = (id: QualityCategoryId): QualityCategoryCheck => ({
  id,
  status: 'not_measured',
  score: -1,
  threshold: 1,
});

const hasTraceability = (traceability: QualityTraceabilityInput | undefined): boolean =>
  hasText(traceability?.sourcePublicId) &&
  hasText(traceability?.modelTier) &&
  hasText(traceability?.benchmarkMethod) &&
  hasText(traceability?.qaReferenceId);

const hasText = (value: string | undefined): boolean => Boolean(value?.trim());

const buildCategoryRate = (
  reports: QualityReport[],
  categoryId: QualityCategoryId,
  threshold: number,
): BenchmarkQualityRate =>
  buildRate(
    reports.filter((report) => report.categories[categoryId].status !== 'not_measured'),
    (report) => report.categories[categoryId].status === 'passed',
    threshold,
  );

const buildRate = (
  reports: QualityReport[],
  isPassed: (report: QualityReport) => boolean,
  threshold: number,
): BenchmarkQualityRate => {
  const total = reports.length;
  const passed = reports.filter(isPassed).length;
  const passRate = total === 0 ? 1 : passed / total;
  const status: BenchmarkRateStatus =
    total === 0 ? 'not_applicable' : passRate >= threshold ? 'passed' : 'failed';

  return {
    total,
    passed,
    passRate,
    threshold,
    meetsThreshold: total > 0 && passRate >= threshold,
    status,
  };
};

const isExtremeHorizontalFamily = (family: AdFormatFamily): boolean =>
  family === 'extremeHorizontal' || family === 'ultraWide';

const isStandardSocialFamily = (family: AdFormatFamily): boolean =>
  family === 'square' ||
  family === 'moderateHorizontal' ||
  family === 'vertical' ||
  family === 'skyscraper';
