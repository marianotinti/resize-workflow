import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FAL_MODEL_ENDPOINTS } from '../../../../server/ad-resize/falClient';
import { getAdFormatById } from './adFormats';
import {
  buildBackgroundFalInput,
  chooseBackgroundStrategy,
} from './backgroundStrategy';
import type { SceneElement, SceneGraph } from './sceneGraph';

const buildSceneGraph = (hasText = true): SceneGraph => ({
  jobId: 'job_bg',
  source: { width: 1080, height: 1080, imageUrl: 'https://assets.example/source.png' },
  elements: [
    {
      id: 'background',
      role: 'background',
      label: 'Background',
      bbox: { x: 0, y: 0, width: 1080, height: 1080 },
      sourceUrl: 'https://assets.example/background.png',
      confidence: 1,
      detectionStatus: 'detected',
      criticality: 'background',
      preserveAspectRatio: false,
      allowedOps: ['crop', 'extend', 'blur', 'inpaint'],
      forbiddenOps: [],
    },
    {
      id: 'product',
      role: 'product',
      label: 'Product',
      bbox: { x: 580, y: 310, width: 390, height: 480 },
      sourceUrl: 'https://assets.example/product.png',
      confidence: 1,
      detectionStatus: 'detected',
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move', 'mask_refine'],
      forbiddenOps: ['regenerate_product'],
    },
    ...(hasText
      ? [
          {
            id: 'headline',
            role: 'text' as const,
            label: 'Headline',
            bbox: { x: 80, y: 160, width: 420, height: 110 },
            text: 'Hasta 40% OFF',
            confidence: 0.9,
            detectionStatus: 'detected' as const,
            criticality: 'critical' as const,
            preserveAspectRatio: true,
            allowedOps: ['scale', 'move', 'reflow', 'resize_font', 'hide_if_allowed'],
            forbiddenOps: ['alter_text'],
          } satisfies SceneElement,
        ]
      : []),
  ],
  memory: {
    criticalElements: ['product', 'logo', 'text'],
    optionalElements: [],
    forbiddenChanges: ['regenerate_product', 'regenerate_logo', 'alter_text'],
  },
});

describe('chooseBackgroundStrategy', () => {
  it('uses text removal before recomposition when source text exists', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const strategy = chooseBackgroundStrategy(format, buildSceneGraph(true));

    assert.equal(strategy.kind, 'remove_text_then_extend');
    assert.equal(strategy.primaryFalEndpoint, FAL_MODEL_ENDPOINTS.textRemoval);
    assert.equal(strategy.fallbackKind, 'cover_crop');
    assert.deepEqual(strategy.protectedElementIds, ['product', 'headline']);
  });

  it('uses background extension for ultra-wide targets', () => {
    const format = getAdFormatById('web_1280x100');
    assert.ok(format);

    const strategy = chooseBackgroundStrategy(format, buildSceneGraph(false));

    assert.equal(strategy.kind, 'outpaint_extend');
    assert.equal(strategy.primaryFalEndpoint, FAL_MODEL_ENDPOINTS.gptImageEdit);
    assert.equal(strategy.fallbackKind, 'contain_blur_pad');
  });

  it('uses deterministic cover crop when no cleanup or extension is required', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const strategy = chooseBackgroundStrategy(format, buildSceneGraph(false));

    assert.equal(strategy.kind, 'cover_crop');
    assert.equal(strategy.primaryFalEndpoint, undefined);
    assert.equal(strategy.fallbackKind, 'contain_blur_pad');
  });
});

describe('buildBackgroundFalInput', () => {
  it('builds text-removal input from the source image url', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);
    const strategy = chooseBackgroundStrategy(format, buildSceneGraph(true));

    assert.deepEqual(buildBackgroundFalInput(strategy, 'https://assets.example/source.png'), {
      endpoint: FAL_MODEL_ENDPOINTS.textRemoval,
      input: {
        image_url: 'https://assets.example/source.png',
        output_format: 'png',
      },
    });
  });

  it('builds masked edit input for background extension', () => {
    const format = getAdFormatById('web_1280x100');
    assert.ok(format);
    const strategy = chooseBackgroundStrategy(format, buildSceneGraph(false));

    const falInput = buildBackgroundFalInput(strategy, 'https://assets.example/source.png', 'https://assets.example/mask.png');

    assert.equal(falInput.endpoint, FAL_MODEL_ENDPOINTS.gptImageEdit);
    assert.deepEqual(falInput.input.image_urls, ['https://assets.example/source.png']);
    assert.equal(falInput.input.mask_image_url, 'https://assets.example/mask.png');
    assert.equal(falInput.input.image_size, 'auto');
  });
});
