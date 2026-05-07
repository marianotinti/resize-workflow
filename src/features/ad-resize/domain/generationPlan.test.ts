import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type CanvasResizeFormat, getAdFormatById } from './adFormats';
import type { AssetManifest } from './assetManifest';
import { chooseGenerationPlan, getScaledOpenAISize } from './generationPlan';

const buildManifest = (): AssetManifest => ({
  jobId: 'job_123',
  campaignId: 'campaign_456',
  source: {
    publicId: 'campaign/source-creative',
  },
  assets: {
    product: {
      bbox: { x: 120, y: 80, width: 420, height: 360 },
      alphaUrl: 'https://assets.example/product.png',
      confidence: 0.94,
      detectionStatus: 'detected',
    },
    logo: {
      bbox: { x: 40, y: 40, width: 180, height: 72 },
      rasterUrl: 'https://assets.example/logo.png',
      confidence: 0.9,
      detectionStatus: 'detected',
    },
    texts: [
      {
        bbox: { x: 240, y: 460, width: 520, height: 96 },
        text: 'Summer sale',
        confidence: 0.88,
        detectionStatus: 'detected',
      },
    ],
    background: {
      cleanUrl: 'https://assets.example/background.png',
      detectionStatus: 'detected',
    },
  },
  layoutFingerprint: {
    visualCenter: { x: 512, y: 384 },
    primaryAxis: 'balanced',
    relativeAnchors: [
      { asset: 'product', anchor: 'center', point: { x: 0.5, y: 0.55 } },
      { asset: 'logo', anchor: 'top', point: { x: 0.2, y: 0.1 } },
    ],
  },
  traceability: {
    modelTier: 'tier1_current_cv',
    benchmarkMethod: 'deterministic_current_cv',
  },
});

describe('chooseGenerationPlan', () => {
  it('routes moderate ratios to OpenAI with a scaled custom master', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const plan = chooseGenerationPlan(format);

    assert.equal(plan.provider, 'openai');
    assert.equal(plan.model, 'gpt-image-2');
    assert.equal(plan.route, 'gptImageScaledMaster');
    assert.equal(plan.strategy, 'scaledMaster');
    assert.equal(plan.renderStrategy, 'scaledMasterDownscale');
    assert.equal(plan.finalRenderer, 'sharp');
    assert.equal(plan.requiresRemoteCvAssets, true);
    assert.equal(plan.finalSize.width, 300);
    assert.equal(plan.finalSize.height, 250);
    assert.ok(plan.masterSize.width % 16 === 0);
    assert.ok(plan.masterSize.height % 16 === 0);
    assert.ok(plan.masterSize.width * plan.masterSize.height >= 655_360);
  });

  it('routes extreme horizontal formats to Gemini middle-strip masters', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const plan = chooseGenerationPlan(format);

    assert.equal(plan.provider, 'gemini');
    assert.equal(plan.model, 'gemini-3.1-flash-image-preview');
    assert.equal(plan.route, 'geminiRatioMaster');
    assert.equal(plan.strategy, 'middleStrip');
    assert.equal(plan.renderStrategy, 'middleStripCrop');
    assert.equal(plan.finalRenderer, 'sharp');
    assert.equal(plan.providerAspectRatio, '8:1');
    assert.deepEqual(plan.finalSize, { width: 300, height: 50 });
    assert.ok(plan.activeArea);
  });

  it('uses an extension route for ultra-wide formats beyond Gemini native ratios', () => {
    const format = getAdFormatById('web_1280x100');
    assert.ok(format);

    const plan = chooseGenerationPlan(format);

    assert.equal(plan.provider, 'gemini');
    assert.equal(plan.route, 'geminiExtremeStrip');
    assert.equal(plan.renderStrategy, 'extremeHorizontalExtend');
    assert.equal(plan.providerAspectRatio, '8:1');
    assert.equal(plan.allowSimplified, true);
    assert.ok(plan.retryStrategies.includes('bannerRescue'));
  });

  it('builds renderer input from manifest assets and format safe zones', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);
    const manifest = buildManifest();

    const plan = chooseGenerationPlan(format, manifest);

    assert.equal(plan.rendererInput.sourcePublicId, 'campaign/source-creative');
    assert.equal(plan.rendererInput.selectedRatio, '1:1');
    assert.deepEqual(plan.rendererInput.targetSafeZone, format.safeZone);
    assert.equal(plan.rendererInput.productPlacement.preserveAspectRatio, true);
    assert.equal(plan.rendererInput.productPlacement.sourceBox, manifest.assets.product.bbox);
    assert.equal(plan.rendererInput.logoPlacement.preserveAspectRatio, true);
    assert.equal(plan.rendererInput.logoPlacement.sourceBox, manifest.assets.logo.bbox);
    assert.equal(plan.rendererInput.textPlacement.gatedByOcrReadability, true);
    assert.equal(plan.rendererInput.textPlacement.sourceTextCount, 1);
    assert.equal(plan.rendererInput.allowSimplifiedOutput, false);
    assert.equal(plan.rendererInput.useStackedHierarchy, false);
  });

  it('selects the 8:1 ladder item and allows simplification for ultra-wide render input', () => {
    const format = getAdFormatById('web_1280x100');
    assert.ok(format);

    const plan = chooseGenerationPlan(format, buildManifest());

    assert.equal(plan.rendererInput.selectedRatio, '8:1');
    assert.deepEqual(plan.rendererInput.targetSafeZone, format.safeZone);
    assert.equal(plan.rendererInput.allowSimplifiedOutput, true);
    assert.equal(plan.rendererInput.useStackedHierarchy, false);
  });

  it('selects vertical ladder items and stacked hierarchy for skyscraper render input', () => {
    const format = getAdFormatById('dv360_160x600');
    assert.ok(format);

    const plan = chooseGenerationPlan(format, buildManifest());

    assert.equal(plan.rendererInput.selectedRatio, '1:4');
    assert.equal(plan.rendererInput.useStackedHierarchy, true);
    assert.equal(plan.rendererInput.allowSimplifiedOutput, true);
  });

  it('selects the closest social vertical ladder item', () => {
    const format = getAdFormatById('meta_1080x1920');
    assert.ok(format);

    const plan = chooseGenerationPlan(format);

    assert.equal(plan.rendererInput.selectedRatio, '9:16');
    assert.deepEqual(plan.rendererInput.targetSafeZone, format.safeZone);
  });

  it('selects the closest ladder ratio with deterministic math', () => {
    const format: CanvasResizeFormat = {
      ...getAdFormatById('web_360x156')!,
      id: 'test_21x9',
      width: 2100,
      height: 900,
    };

    const plan = chooseGenerationPlan(format);

    assert.equal(plan.rendererInput.selectedRatio, '21:9');
  });
});

describe('getScaledOpenAISize', () => {
  it('returns multiples of 16 within OpenAI pixel constraints', () => {
    const size = getScaledOpenAISize({ width: 360, height: 156 });

    assert.equal(size.width % 16, 0);
    assert.equal(size.height % 16, 0);
    assert.ok(size.width / size.height <= 3);
    assert.ok(size.width * size.height >= 655_360);
    assert.ok(size.width <= 3840);
    assert.ok(size.height <= 3840);
  });
});
