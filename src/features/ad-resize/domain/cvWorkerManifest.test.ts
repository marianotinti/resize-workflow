import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { hasMinimumAssetTraceability } from './assetManifest';
import { buildAssetManifestFromCvWorker } from './cvWorkerManifest';

describe('buildAssetManifestFromCvWorker', () => {
  it('maps text-only current worker output into a valid manifest without heavy asset detections', () => {
    const manifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'needs_model',
        source: { image_url: 'https://cdn.example.com/source.png' },
        assets: [
          {
            kind: 'text',
            text: 'SALE',
            confidence: 0.98,
            bbox: [10, 20, 110, 70],
          },
        ],
        outputs: {
          manifest_url: 's3://bucket/jobs/job-assets/extract_assets/job-assets-assets.json',
        },
      },
    });

    assert.equal(hasMinimumAssetTraceability(manifest), true);
    assert.deepEqual(manifest.source, {
      publicId: 'campaigns/summer/source-master',
      imageUrl: 'https://cdn.example.com/source.png',
    });
    assert.deepEqual(manifest.assets.texts, [
      {
        bbox: { x: 10, y: 20, width: 100, height: 50 },
        text: 'SALE',
        confidence: 0.98,
        detectionStatus: 'detected',
      },
    ]);
    assert.equal(manifest.assets.product.confidence, 0);
    assert.equal(manifest.assets.product.detectionStatus, 'placeholder');
    assert.equal(manifest.assets.logo.confidence, 0);
    assert.equal(manifest.assets.logo.detectionStatus, 'placeholder');
    assert.equal(manifest.assets.background.detectionStatus, 'placeholder');
    assert.equal(manifest.traceability.modelTier, 'tier1_current_cv');
    assert.equal(manifest.traceability.benchmarkMethod, 'deterministic_current_cv');
  });

  it('maps worker product and logo bbox arrays to manifest geometry', () => {
    const manifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'completed',
        assets: [
          {
            kind: 'product',
            confidence: 0.91,
            bbox: [25, 50, 225, 450],
            outputs: { alpha_url: 's3://bucket/jobs/job-assets/product-alpha.png' },
          },
          {
            kind: 'logo',
            confidence: 0.87,
            bbox: [300, 32, 420, 92],
            outputs: { raster_url: 's3://bucket/jobs/job-assets/logo.png' },
          },
        ],
        outputs: {
          manifest_url: 's3://bucket/jobs/job-assets/extract_assets/job-assets-assets.json',
        },
      },
    });

    assert.deepEqual(manifest.assets.product, {
      bbox: { x: 25, y: 50, width: 200, height: 400 },
      alphaUrl: 's3://bucket/jobs/job-assets/product-alpha.png',
      confidence: 0.91,
      detectionStatus: 'detected',
    });
    assert.deepEqual(manifest.assets.logo, {
      bbox: { x: 300, y: 32, width: 120, height: 60 },
      rasterUrl: 's3://bucket/jobs/job-assets/logo.png',
      confidence: 0.87,
      detectionStatus: 'detected',
    });
  });

  it('allows explicit heavy CV benchmark traceability without making it the default', () => {
    const defaultManifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'needs_model',
        assets: [],
      },
    });
    const benchmarkManifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      traceability: {
        modelTier: 'tier2_heavy_cv_benchmark',
        benchmarkMethod: 'deterministic_heavy_cv',
      },
      isBenchmarkResponse: true,
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'completed',
        assets: [],
      },
    });

    assert.deepEqual(defaultManifest.traceability, {
      modelTier: 'tier1_current_cv',
      benchmarkMethod: 'deterministic_current_cv',
    });
    assert.deepEqual(benchmarkManifest.traceability, {
      modelTier: 'tier2_heavy_cv_benchmark',
      benchmarkMethod: 'deterministic_heavy_cv',
    });
  });

  it('does not allow Tier 2 traceability for non-benchmark responses', () => {
    const manifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      traceability: {
        modelTier: 'tier2_heavy_cv_benchmark',
        benchmarkMethod: 'deterministic_heavy_cv',
      },
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'completed',
        assets: [],
      },
    });

    assert.deepEqual(manifest.traceability, {
      modelTier: 'tier1_current_cv',
      benchmarkMethod: 'deterministic_current_cv',
    });
  });

  it('normalizes malformed worker assets without throwing or leaking invalid geometry', () => {
    const manifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'completed',
        assets: [
          null,
          'not-an-asset',
          { kind: 'unknown', bbox: [1, 2, 3, 4], confidence: 1 },
          { kind: 'text', text: 'BAD', bbox: [30, 20, 10, 40], confidence: 0.9 },
          { kind: 'text', text: 'NOPE', bbox: [1, 2, 3], confidence: 0.8 },
          { kind: 'text', text: 'SAFE', bbox: [4, 5, 24, 25], confidence: 'high' },
          { kind: 'product', bbox: [40, 40, 10, 10], confidence: 0.5 },
          { kind: 'logo', bbox: [100, 120, 180, 160], confidence: 0.7 },
        ],
      },
    });

    assert.deepEqual(manifest.assets.texts, [
      {
        bbox: { x: 4, y: 5, width: 20, height: 20 },
        text: 'SAFE',
        confidence: 0,
        detectionStatus: 'detected',
      },
    ]);
    assert.equal(manifest.assets.product.detectionStatus, 'placeholder');
    assert.deepEqual(manifest.assets.logo.bbox, { x: 100, y: 120, width: 80, height: 40 });
    assert.equal(manifest.assets.logo.confidence, 0.7);
    assert.equal(Number.isNaN(manifest.assets.product.bbox.width), false);
  });

  it('treats non-array worker assets as empty asset output', () => {
    const manifest = buildAssetManifestFromCvWorker({
      jobId: 'job-assets',
      campaignId: 'campaign-summer-2026',
      sourcePublicId: 'campaigns/summer/source-master',
      sourceImageUrl: 'https://cdn.example.com/source.png',
      response: {
        operation: 'extract_assets',
        job_id: 'job-assets',
        status: 'completed',
        assets: { kind: 'text', text: 'not an array' },
      },
    });

    assert.equal(manifest.assets.texts.length, 0);
    assert.equal(manifest.assets.product.detectionStatus, 'placeholder');
    assert.equal(manifest.assets.logo.detectionStatus, 'placeholder');
  });
});
