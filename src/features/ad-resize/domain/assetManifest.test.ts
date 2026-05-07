import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildManifestTraceability,
  hasDetectedAssetEvidence,
  hasMinimumAssetTraceability,
  type AssetManifest,
  type BenchmarkMethod,
  type ModelTier,
} from './assetManifest';

const productBox = { x: 120, y: 220, width: 420, height: 560 };
const logoBox = { x: 56, y: 64, width: 180, height: 72 };

const buildManifest = (overrides: Partial<AssetManifest> = {}): AssetManifest => ({
  jobId: 'job-123',
  campaignId: 'campaign-summer-2026',
  source: {
    publicId: 'campaigns/summer/source-master',
  },
  assets: {
    product: {
      bbox: productBox,
      alphaUrl: 'https://assets.example.com/product-alpha.png',
      confidence: 0.94,
      detectionStatus: 'detected',
    },
    logo: {
      bbox: logoBox,
      rasterUrl: 'https://assets.example.com/logo.png',
      confidence: 0.88,
      detectionStatus: 'detected',
    },
    texts: [
      {
        bbox: { x: 200, y: 90, width: 340, height: 96 },
        text: 'Summer offer',
        confidence: 0.91,
        detectionStatus: 'detected',
      },
    ],
    background: {
      cleanUrl: 'https://assets.example.com/background-clean.png',
      detectionStatus: 'detected',
    },
  },
  layoutFingerprint: {
    visualCenter: { x: 540, y: 540 },
    primaryAxis: 'balanced',
    relativeAnchors: [
      {
        asset: 'product',
        anchor: 'center',
        point: { x: 0.54, y: 0.58 },
      },
    ],
  },
  traceability: buildManifestTraceability({
    modelTier: 'tier1_current_cv',
    benchmarkMethod: 'deterministic_current_cv',
  }),
  ...overrides,
});

describe('asset manifest contract', () => {
  it('builds traceability metadata from the selected model tier and benchmark method', () => {
    const modelTier: ModelTier = 'tier0_cloudinary_renderer';
    const benchmarkMethod: BenchmarkMethod = 'cloudinary_baseline';

    assert.deepEqual(
      buildManifestTraceability({
        modelTier,
        benchmarkMethod,
      }),
      {
        modelTier: 'tier0_cloudinary_renderer',
        benchmarkMethod: 'cloudinary_baseline',
      },
    );
  });

  it('accepts manifests with source, asset, layout and benchmark traceability', () => {
    assert.equal(hasMinimumAssetTraceability(buildManifest()), true);
  });

  it('rejects manifests without minimum source and asset traceability', () => {
    assert.equal(
      hasMinimumAssetTraceability(
        buildManifest({
          source: { publicId: '' },
        }),
      ),
      false,
    );

    assert.equal(
      hasMinimumAssetTraceability(
        buildManifest({
          assets: {
            ...buildManifest().assets,
            product: {
              bbox: productBox,
              alphaUrl: '',
              confidence: 0.94,
              detectionStatus: 'detected',
            },
          },
        }),
      ),
      false,
    );
  });

  it('distinguishes placeholder completeness from detected asset evidence', () => {
    const placeholderManifest = buildManifest({
      assets: {
        product: {
          bbox: productBox,
          alphaUrl: 'placeholder://job-123/product-alpha.png',
          confidence: 0,
          detectionStatus: 'placeholder',
        },
        logo: {
          bbox: logoBox,
          rasterUrl: 'placeholder://job-123/logo.png',
          confidence: 0,
          detectionStatus: 'placeholder',
        },
        texts: [],
        background: {
          cleanUrl: 'https://assets.example.com/source.png',
          detectionStatus: 'placeholder',
        },
      },
    });

    assert.equal(hasMinimumAssetTraceability(placeholderManifest), true);
    assert.equal(hasDetectedAssetEvidence(placeholderManifest), false);
    assert.equal(hasDetectedAssetEvidence(buildManifest()), true);
  });
});
