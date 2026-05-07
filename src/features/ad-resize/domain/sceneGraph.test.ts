import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AssetManifest } from './assetManifest';
import {
  buildSceneGraphFromBoxes,
  buildSceneGraphFromManifest,
  getSceneGraphReadiness,
} from './sceneGraph';
import type { UserBoundingBox } from '../../../types/layers';

const buildManifest = (overrides: Partial<AssetManifest> = {}): AssetManifest => ({
  jobId: 'job_123',
  campaignId: 'campaign_456',
  source: {
    publicId: 'creative/source',
    imageUrl: 'https://assets.example/source.png',
  },
  assets: {
    product: {
      bbox: { x: 500, y: 260, width: 320, height: 420 },
      alphaUrl: 'https://assets.example/product.png',
      confidence: 0.93,
      detectionStatus: 'detected',
    },
    logo: {
      bbox: { x: 64, y: 48, width: 180, height: 64 },
      rasterUrl: 'https://assets.example/logo.png',
      confidence: 0.9,
      detectionStatus: 'detected',
    },
    texts: [
      {
        bbox: { x: 80, y: 180, width: 420, height: 100 },
        text: 'Hasta 40% OFF',
        confidence: 0.87,
        detectionStatus: 'detected',
      },
    ],
    background: {
      cleanUrl: 'https://assets.example/background.png',
      detectionStatus: 'detected',
    },
  },
  layoutFingerprint: {
    visualCenter: { x: 0.5, y: 0.5 },
    primaryAxis: 'balanced',
    relativeAnchors: [{ asset: 'product', anchor: 'center', point: { x: 0.5, y: 0.5 } }],
  },
  traceability: {
    modelTier: 'tier1_current_cv',
    benchmarkMethod: 'deterministic_current_cv',
  },
  ...overrides,
});

describe('buildSceneGraphFromManifest', () => {
  it('creates critical scene elements for product, logo, text and background', () => {
    const sceneGraph = buildSceneGraphFromManifest(buildManifest());

    assert.equal(sceneGraph.source.width, 0);
    assert.equal(sceneGraph.elements.some((element) => element.role === 'background'), true);
    assert.equal(sceneGraph.elements.some((element) => element.role === 'product' && element.criticality === 'critical'), true);
    assert.equal(sceneGraph.elements.some((element) => element.role === 'logo' && element.criticality === 'critical'), true);
    assert.equal(sceneGraph.elements.some((element) => element.role === 'text' && element.text === 'Hasta 40% OFF'), true);
    assert.deepEqual(sceneGraph.memory.criticalElements, ['product', 'logo', 'text']);
    assert.equal(sceneGraph.memory.forbiddenChanges.includes('regenerate_logo'), true);
  });

  it('marks graph as needing assisted assets when product or logo are placeholders', () => {
    const manifest = buildManifest({
      assets: {
        ...buildManifest().assets,
        product: {
          bbox: { x: 0, y: 0, width: 1, height: 1 },
          alphaUrl: 'placeholder://job_123/product-alpha.png',
          confidence: 0,
          detectionStatus: 'placeholder',
        },
      },
    });

    const sceneGraph = buildSceneGraphFromManifest(manifest);
    const readiness = getSceneGraphReadiness(sceneGraph);

    assert.equal(readiness.status, 'needs_assisted_assets');
    assert.deepEqual(readiness.missingCriticalRoles, ['product']);
  });
});

describe('buildSceneGraphFromBoxes', () => {
  it('converts assisted boxes into detected scene elements with source geometry', () => {
    const boxes: UserBoundingBox[] = [
      { id: 'box_product', label: 'Producto principal', bbox: [580, 310, 970, 790], mode: 'shaped' },
      { id: 'box_logo', label: 'Logo marca', bbox: [80, 70, 240, 118], mode: 'shaped' },
      { id: 'box_headline', label: 'Texto headline', bbox: [80, 160, 500, 270], mode: 'text' },
    ];

    const sceneGraph = buildSceneGraphFromBoxes({
      jobId: 'job_boxed',
      source: { width: 1080, height: 1080, imageUrl: 'data:image/png;base64,source' },
      boxes,
    });

    assert.equal(sceneGraph.source.width, 1080);
    assert.equal(sceneGraph.elements.find((element) => element.id === 'box_product')?.role, 'product');
    assert.deepEqual(sceneGraph.elements.find((element) => element.id === 'box_logo')?.bbox, {
      x: 80,
      y: 70,
      width: 160,
      height: 48,
    });
    assert.equal(getSceneGraphReadiness(sceneGraph).status, 'ready');
  });
});
