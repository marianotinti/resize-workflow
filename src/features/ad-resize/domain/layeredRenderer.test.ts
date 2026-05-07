import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderLayeredOutput } from './layeredRenderer';
import type { LayeredLayoutPlan } from './layoutSolver';

describe('renderLayeredOutput', () => {
  it('returns exact output dimensions and draws visible layers by z-index', async () => {
    const calls: string[] = [];
    const layout: LayeredLayoutPlan = {
      formatId: 'dv360_300x250',
      width: 300,
      height: 250,
      strategy: 'standard_recompose',
      safeArea: { x: 18, y: 20, width: 264, height: 210 },
      layers: [
        {
          elementId: 'product',
          role: 'product',
          sourceUrl: 'product.png',
          x: 200,
          y: 80,
          width: 60,
          height: 80,
          zIndex: 2,
          visible: true,
          preserveAspectRatio: true,
        },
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
          elementId: 'cta',
          role: 'text',
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          zIndex: 3,
          visible: false,
          preserveAspectRatio: true,
        },
      ],
    };

    const output = await renderLayeredOutput(layout, {
      createCanvas: (width, height) => ({
        width,
        height,
        drawImage: (source, placement) => {
          calls.push(`${source}:${placement.x},${placement.y}`);
        },
        toDataUrl: () => 'data:image/png;base64,rendered',
      }),
    });

    assert.equal(output.width, 300);
    assert.equal(output.height, 250);
    assert.equal(output.dataUrl, 'data:image/png;base64,rendered');
    assert.deepEqual(calls, ['background.png:0,0', 'product.png:200,80']);
  });
});
