import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getAdFormatById } from './adFormats';
import { solveLayeredLayout } from './layoutSolver';
import type { SceneGraph } from './sceneGraph';

const buildSceneGraph = (): SceneGraph => ({
  jobId: 'job_layout',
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
    {
      id: 'logo',
      role: 'logo',
      label: 'Logo',
      bbox: { x: 80, y: 70, width: 160, height: 48 },
      sourceUrl: 'https://assets.example/logo.png',
      confidence: 1,
      detectionStatus: 'detected',
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move'],
      forbiddenOps: ['regenerate_logo'],
    },
    {
      id: 'cta',
      role: 'text',
      label: 'CTA',
      bbox: { x: 80, y: 850, width: 280, height: 70 },
      text: 'Comprar ahora',
      confidence: 1,
      detectionStatus: 'detected',
      criticality: 'critical',
      preserveAspectRatio: true,
      allowedOps: ['scale', 'move', 'resize_font', 'hide_if_allowed'],
      forbiddenOps: ['alter_text'],
    },
  ],
  memory: {
    criticalElements: ['product', 'logo', 'text'],
    optionalElements: [],
    forbiddenChanges: ['regenerate_product', 'regenerate_logo', 'alter_text'],
  },
});

describe('solveLayeredLayout', () => {
  it('keeps product and logo inside safe zones while preserving aspect ratio', () => {
    const format = getAdFormatById('dv360_300x250');
    assert.ok(format);

    const layout = solveLayeredLayout(format, buildSceneGraph());
    const product = layout.layers.find((layer) => layer.elementId === 'product');
    const logo = layout.layers.find((layer) => layer.elementId === 'logo');
    assert.ok(product);
    assert.ok(logo);

    assert.equal(product.visible, true);
    assert.equal(logo.visible, true);
    assert.equal(Number((product.width / product.height).toFixed(3)), Number((390 / 480).toFixed(3)));
    assert.ok(product.x >= layout.safeArea.x);
    assert.ok(product.x + product.width <= layout.safeArea.x + layout.safeArea.width);
    assert.ok(logo.y >= layout.safeArea.y);
  });

  it('hides optional text-like layers on very short formats', () => {
    const format = getAdFormatById('dv360_300x50');
    assert.ok(format);

    const layout = solveLayeredLayout(format, buildSceneGraph());
    const cta = layout.layers.find((layer) => layer.elementId === 'cta');

    assert.ok(cta);
    assert.equal(cta.visible, false);
    assert.equal(cta.reason, 'target_height_below_text_threshold');
  });

  it('uses stacked hierarchy for vertical formats', () => {
    const format = getAdFormatById('dv360_300x600');
    assert.ok(format);

    const layout = solveLayeredLayout(format, buildSceneGraph());
    const logo = layout.layers.find((layer) => layer.elementId === 'logo');
    const product = layout.layers.find((layer) => layer.elementId === 'product');
    assert.ok(logo);
    assert.ok(product);

    assert.equal(layout.strategy, 'vertical_stack');
    assert.ok(logo.y < product.y);
  });
});
