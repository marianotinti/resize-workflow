import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from '../../src/features/ad-resize/domain/adFormats';
import { chooseBackgroundStrategy } from '../../src/features/ad-resize/domain/backgroundStrategy';
import type { SceneGraph } from '../../src/features/ad-resize/domain/sceneGraph';
import { FAL_MODEL_ENDPOINTS } from './falClient';
import { prepareBackground } from './backgroundPreparation';

describe('prepareBackground', () => {
  it('uses fal queue submit/status/result and returns real request traceability', async () => {
    const strategy = chooseBackgroundStrategy(requireFormat('dv360_300x250'), buildSceneGraph(true));
    const calls: string[] = [];
    const fakeFetch = async (url: string): Promise<Response> => {
      calls.push(url);
      if (url === `https://queue.fal.run/${FAL_MODEL_ENDPOINTS.textRemoval}`) {
        return Response.json({ request_id: 'fal-req-1' });
      }
      if (url.endsWith('/status')) {
        return Response.json({ status: 'COMPLETED' });
      }
      return Response.json({ images: [{ url: 'https://fal.media/background.png' }] });
    };

    const result = await prepareBackground(
      {
        sourceImageUrl: 'https://assets.example/source.png',
        strategy,
        falApiKey: 'fal-secret',
        pollIntervalMs: 0,
        timeoutMs: 1000,
      },
      fakeFetch,
    );

    assert.equal(result.imageUrl, 'https://fal.media/background.png');
    assert.deepEqual(result.falRequestIds, ['fal-req-1']);
    assert.equal(result.fallback, false);
    assert.equal(calls.length, 3);
  });

  it('uses explicit local fallback when fal credentials are unavailable', async () => {
    const strategy = chooseBackgroundStrategy(requireFormat('web_1280x100'), buildSceneGraph(false));

    const result = await prepareBackground({
      sourceImageUrl: 'data:image/png;base64,source',
      strategy,
      falApiKey: '',
      pollIntervalMs: 0,
      timeoutMs: 1000,
    });

    assert.match(result.imageUrl, /^data:image\/svg\+xml;base64,/);
    assert.deepEqual(result.falRequestIds, []);
    assert.equal(result.fallback, true);
    assert.equal(result.fallbackReason, 'missing_fal_key');
  });
});

const requireFormat = (id: string) => {
  const format = getAdFormatById(id);
  assert.ok(format);
  return format;
};

const buildSceneGraph = (hasText: boolean): SceneGraph => ({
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
        },
      ]
      : []),
  ],
  memory: {
    criticalElements: ['product', 'logo', 'text'],
    optionalElements: [],
    forbiddenChanges: ['regenerate_product', 'regenerate_logo', 'alter_text'],
  },
});
