import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluateComposerQuality } from './composerQuality';
import type { LayeredLayoutPlan } from './layoutSolver';

const buildLayout = (overrides: Partial<LayeredLayoutPlan> = {}): LayeredLayoutPlan => ({
  formatId: 'dv360_300x250',
  width: 300,
  height: 250,
  strategy: 'standard_recompose',
  safeArea: { x: 18, y: 20, width: 264, height: 210 },
  layers: [
    {
      elementId: 'background',
      role: 'background',
      sourceUrl: 'background.png',
      x: 0,
      y: 0,
      width: 300,
      height: 250,
      zIndex: 0,
      visible: true,
      preserveAspectRatio: false,
    },
    {
      elementId: 'product',
      role: 'product',
      sourceUrl: 'product.png',
      x: 210,
      y: 70,
      width: 55,
      height: 68,
      zIndex: 2,
      visible: true,
      preserveAspectRatio: true,
    },
    {
      elementId: 'logo',
      role: 'logo',
      sourceUrl: 'logo.png',
      x: 20,
      y: 25,
      width: 60,
      height: 18,
      zIndex: 1,
      visible: true,
      preserveAspectRatio: true,
    },
  ],
  ...overrides,
});

describe('evaluateComposerQuality', () => {
  it('passes exact dimensions and visible critical layers', () => {
    const report = evaluateComposerQuality({
      layout: buildLayout(),
      actualSize: { width: 300, height: 250 },
      requiredRoles: ['product', 'logo'],
      traceability: { jobId: 'job_1', falRequestIds: ['req_1'] },
    });

    assert.equal(report.status, 'passed');
    assert.deepEqual(report.failureReasons, []);
  });

  it('fails for size mismatch and missing critical layers', () => {
    const report = evaluateComposerQuality({
      layout: buildLayout({
        layers: buildLayout().layers.map((layer) =>
          layer.role === 'product' ? { ...layer, visible: false } : layer,
        ),
      }),
      actualSize: { width: 301, height: 250 },
      requiredRoles: ['product', 'logo'],
      traceability: { jobId: 'job_1', falRequestIds: [] },
    });

    assert.equal(report.status, 'failed');
    assert.equal(report.failureReasons.includes('size_mismatch'), true);
    assert.equal(report.failureReasons.includes('critical_layer_missing'), true);
    assert.equal(report.failureReasons.includes('traceability_missing'), true);
  });

  it('fails for critical layers outside canvas', () => {
    const report = evaluateComposerQuality({
      layout: buildLayout({
        layers: buildLayout().layers.map((layer) =>
          layer.role === 'logo' ? { ...layer, x: -4 } : layer,
        ),
      }),
      actualSize: { width: 300, height: 250 },
      requiredRoles: ['product', 'logo'],
      traceability: { jobId: 'job_1', falRequestIds: ['req_1'] },
    });

    assert.equal(report.failureReasons.includes('critical_layer_outside_canvas'), true);
  });
});
