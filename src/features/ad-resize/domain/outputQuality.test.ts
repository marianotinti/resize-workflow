import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from './adFormats';
import {
  createOutputMetadata,
  evaluateDeterministicQuality,
  type QualityTraceabilityInput,
  summarizeBenchmarkQuality,
} from './outputQuality';

const completeTraceability: QualityTraceabilityInput = {
  sourcePublicId: 'campaign/master',
  modelTier: 'tier1_current_cv',
  benchmarkMethod: 'deterministic_current_cv',
  qaReferenceId: 'qa-job-001',
};

describe('evaluateDeterministicQuality', () => {
  it('fails output when the final pixel size is not exact', () => {
    const format = getAdFormatById('dv360_728x90');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 729, height: 90 },
      productAreaRatio: 0.1,
      logoAreaRatio: 0.03,
      hasOcrText: true,
      visualSimilarityScore: 0.82,
      traceability: completeTraceability,
      retryCount: 0,
    });

    assert.equal(report.status, 'failed');
    assert.ok(report.failureReasons.includes('size_mismatch'));
    assert.equal(report.categories.exactDimensions.status, 'failed');
    assert.equal(report.categories.exactDimensions.score, 0);
  });

  it('fails OCR preservation when expected claim or CTA text is missing', () => {
    const format = getAdFormatById('dv360_728x90');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 728, height: 90 },
      productAreaRatio: 0.1,
      logoAreaRatio: 0.03,
      expectedText: '20% OFF',
      hasOcrText: false,
      visualSimilarityScore: 0.82,
      traceability: completeTraceability,
      retryCount: 0,
    });

    assert.equal(report.status, 'failed');
    assert.ok(report.failureReasons.includes('text_missing'));
    assert.equal(report.categories.ocrPreservation.status, 'failed');
  });

  it('reports product and logo visibility categories independently', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 300, height: 250 },
      productAreaRatio: 0.02,
      logoAreaRatio: 0.001,
      hasOcrText: true,
      visualSimilarityScore: 0.9,
      traceability: completeTraceability,
      retryCount: 0,
    });

    assert.equal(report.categories.productVisibility.status, 'failed');
    assert.equal(report.categories.logoVisibility.status, 'failed');
    assert.ok(report.failureReasons.includes('product_too_small'));
    assert.ok(report.failureReasons.includes('logo_too_small'));
  });

  it('passes traceability when manifest linkage has source, model tier, method and QA reference', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 300, height: 50 },
      productAreaRatio: 0.08,
      logoAreaRatio: 0.02,
      hasOcrText: true,
      visualSimilarityScore: 0.9,
      retryCount: 0,
      traceability: completeTraceability,
    });

    assert.equal(report.categories.traceability.status, 'passed');
  });

  it('fails traceability by default when benchmark QA linkage is missing', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 300, height: 50 },
      productAreaRatio: 0.08,
      logoAreaRatio: 0.02,
      hasOcrText: true,
      visualSimilarityScore: 0.9,
      retryCount: 0,
    });

    assert.equal(report.status, 'failed');
    assert.ok(report.failureReasons.includes('traceability_missing'));
    assert.equal(report.categories.traceability.status, 'failed');
  });

  it('fails traceability when manifest linkage is incomplete', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 300, height: 50 },
      productAreaRatio: 0.08,
      logoAreaRatio: 0.02,
      hasOcrText: true,
      visualSimilarityScore: 0.9,
      retryCount: 0,
      traceability: {
        sourcePublicId: 'campaign/master',
        modelTier: 'tier1_current_cv',
        benchmarkMethod: 'deterministic_current_cv',
      },
    });

    assert.equal(report.status, 'failed');
    assert.equal(report.categories.traceability.status, 'failed');
  });

  it('creates metadata that preserves provider, strategy, sizes, scores and retry count', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 300, height: 50 },
      productAreaRatio: 0.08,
      logoAreaRatio: 0.02,
      hasOcrText: true,
      visualSimilarityScore: 0.9,
      traceability: completeTraceability,
      retryCount: 1,
    });
    const metadata = createOutputMetadata({
      originalName: 'promo.jpg',
      format,
      provider: 'gemini',
      strategy: 'middleStrip',
      masterSize: { width: 2048, height: 256 },
      qualityReport: report,
    });

    assert.equal(metadata.formatId, 'dv360_300x50');
    assert.equal(metadata.provider, 'gemini');
    assert.equal(metadata.strategy, 'middleStrip');
    assert.deepEqual(metadata.finalSize, { width: 300, height: 50 });
    assert.equal(metadata.retryCount, 1);
    assert.ok(metadata.qaScores.productVisible > 0);
  });

  it('records the actual measured output size in metadata when QA saw a mismatch', () => {
    const format = getAdFormatById('dv360_728x90');
    assert.ok(format);

    const report = evaluateDeterministicQuality({
      format,
      actualSize: { width: 729, height: 90 },
      productAreaRatio: 0.1,
      logoAreaRatio: 0.03,
      hasOcrText: true,
      visualSimilarityScore: 0.82,
      traceability: completeTraceability,
      retryCount: 0,
    });
    const metadata = createOutputMetadata({
      originalName: 'promo.jpg',
      format,
      provider: 'gemini',
      strategy: 'middleStrip',
      masterSize: { width: 2048, height: 256 },
      qualityReport: report,
    });

    assert.deepEqual(metadata.finalSize, { width: 729, height: 90 });
  });
});

describe('summarizeBenchmarkQuality', () => {
  it('detects failing extreme bucket and required exact dimension pass rate', () => {
    const extremeFormat = getAdFormatById('dv360_728x90');
    const socialFormat = getAdFormatById('meta_1080x1080');
    assert.ok(extremeFormat);
    assert.ok(socialFormat);

    const summary = summarizeBenchmarkQuality([
      evaluateDeterministicQuality({
        format: extremeFormat,
        actualSize: { width: 728, height: 90 },
        productAreaRatio: 0.1,
        logoAreaRatio: 0.03,
        hasOcrText: true,
        visualSimilarityScore: 0.82,
        traceability: completeTraceability,
        retryCount: 0,
      }),
      evaluateDeterministicQuality({
        format: extremeFormat,
        actualSize: { width: 729, height: 90 },
        productAreaRatio: 0.001,
        logoAreaRatio: 0.001,
        hasOcrText: false,
        visualSimilarityScore: 0.4,
        traceability: completeTraceability,
        retryCount: 1,
      }),
      evaluateDeterministicQuality({
        format: socialFormat,
        actualSize: { width: 1080, height: 1080 },
        productAreaRatio: 0.1,
        logoAreaRatio: 0.03,
        hasOcrText: true,
        visualSimilarityScore: 0.9,
        traceability: completeTraceability,
        retryCount: 0,
      }),
    ]);

    assert.equal(summary.buckets.extremeHorizontal.passRate, 0.5);
    assert.equal(summary.buckets.extremeHorizontal.meetsThreshold, false);
    assert.equal(summary.categories.exactDimensions.passRate, 2 / 3);
    assert.equal(summary.categories.exactDimensions.meetsThreshold, false);
    assert.deepEqual(summary.failedThresholds, ['extremeHorizontal', 'exactDimensions']);
  });

  it('includes skyscraper formats in the standard/social bucket', () => {
    const skyscraperFormat = getAdFormatById('dv360_160x600');
    assert.ok(skyscraperFormat);

    const summary = summarizeBenchmarkQuality([
      evaluateDeterministicQuality({
        format: skyscraperFormat,
        actualSize: { width: 160, height: 600 },
        productAreaRatio: 0.08,
        logoAreaRatio: 0.02,
        hasOcrText: true,
        visualSimilarityScore: 0.9,
        traceability: completeTraceability,
        retryCount: 0,
      }),
    ]);

    assert.equal(summary.buckets.standardSocial.total, 1);
    assert.equal(summary.buckets.standardSocial.passRate, 1);
  });

  it('excludes unmeasured product, logo and OCR checks from category denominators', () => {
    const format = getAdFormatById('meta_1080x1080');
    assert.ok(format);

    const summary = summarizeBenchmarkQuality([
      evaluateDeterministicQuality({
        format,
        actualSize: { width: 1080, height: 1080 },
        visualSimilarityScore: 0.9,
        traceability: completeTraceability,
        retryCount: 0,
      }),
    ]);

    assert.equal(summary.categories.productVisibility.total, 0);
    assert.equal(summary.categories.logoVisibility.total, 0);
    assert.equal(summary.categories.ocrPreservation.total, 0);
    assert.equal(summary.categories.traceability.total, 1);
    assert.equal(summary.categories.traceability.passRate, 1);
  });

  it('counts missing traceability as a failed measured traceability check', () => {
    const format = getAdFormatById('meta_1080x1080');
    assert.ok(format);

    const summary = summarizeBenchmarkQuality([
      evaluateDeterministicQuality({
        format,
        actualSize: { width: 1080, height: 1080 },
        productAreaRatio: 0.1,
        logoAreaRatio: 0.03,
        hasOcrText: true,
        visualSimilarityScore: 0.9,
        retryCount: 0,
      }),
    ]);

    assert.equal(summary.categories.traceability.total, 1);
    assert.equal(summary.categories.traceability.passed, 0);
    assert.equal(summary.categories.traceability.passRate, 0);
  });

  it('marks empty buckets as not applicable instead of silently passing them', () => {
    const summary = summarizeBenchmarkQuality([]);

    assert.equal(summary.buckets.extremeHorizontal.total, 0);
    assert.equal(summary.buckets.extremeHorizontal.status, 'not_applicable');
    assert.equal(summary.buckets.extremeHorizontal.meetsThreshold, false);
    assert.equal(summary.categories.productVisibility.status, 'not_applicable');
  });
});
