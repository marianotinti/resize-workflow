import type { BenchmarkMethod } from './assetManifest';

export interface SmokeBenchmarkPassRateThresholds {
  extremeHorizontalMvp: number;
  standardSocial: number;
  exactDimensionsRequired: boolean;
  exactDimensionsPassRate: number;
}

export interface SmokeBenchmarkPlan {
  sourceImageCount: number;
  criticalFormatIds: string[];
  methods: BenchmarkMethod[];
  minimumPassingScore: number;
  targetPassRate: number;
  passRateThresholds: SmokeBenchmarkPassRateThresholds;
  totalExpectedOutputs: number;
  reportArtifacts: Array<'zip' | 'csv' | 'json'>;
}

export const buildSmokeBenchmarkPlan = (): SmokeBenchmarkPlan => {
  const sourceImageCount = 3;
  const criticalFormatIds = [
    'web_1280x100',
    'web_918x100',
    'dv360_300x50',
    'dv360_728x90',
    'dv360_160x600',
    'dv360_120x600',
    'dv360_300x250',
    'meta_1080x1080',
    'meta_1080x1920',
    'web_360x156',
  ];
  const methods: BenchmarkMethod[] = [
    'cloudinary_baseline',
    'deterministic_current_cv',
    'deterministic_heavy_cv',
  ];
  const passRateThresholds: SmokeBenchmarkPassRateThresholds = {
    extremeHorizontalMvp: 0.55,
    standardSocial: 0.75,
    exactDimensionsRequired: true,
    exactDimensionsPassRate: 1,
  };

  return {
    sourceImageCount,
    criticalFormatIds,
    methods,
    minimumPassingScore: 4,
    targetPassRate: passRateThresholds.standardSocial,
    passRateThresholds,
    totalExpectedOutputs: sourceImageCount * criticalFormatIds.length * methods.length,
    reportArtifacts: ['zip', 'csv', 'json'],
  };
};
