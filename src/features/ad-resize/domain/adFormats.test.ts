import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AD_FORMATS, getAdFormatById } from './adFormats';

describe('AD_FORMATS', () => {
  it('contains the required production formats with exact pixel sizes', () => {
    const required = [
      ['meta_1080x1080', 1080, 1080],
      ['meta_1080x1920', 1080, 1920],
      ['dv360_300x250', 300, 250],
      ['dv360_336x280', 336, 280],
      ['dv360_300x600', 300, 600],
      ['dv360_160x600', 160, 600],
      ['dv360_120x600', 120, 600],
      ['dv360_728x90', 728, 90],
      ['dv360_468x60', 468, 60],
      ['dv360_320x50', 320, 50],
      ['dv360_300x50', 300, 50],
      ['web_1280x100', 1280, 100],
      ['web_918x100', 918, 100],
      ['web_375x100', 375, 100],
      ['web_360x156', 360, 156],
    ] as const;

    for (const [id, width, height] of required) {
      const format = getAdFormatById(id);
      assert.ok(format, `${id} is registered`);
      assert.equal(format.width, width);
      assert.equal(format.height, height);
    }
  });

  it('marks extreme horizontal formats as simplified middle-strip candidates', () => {
    const extremeFormats = AD_FORMATS.filter((format) => format.family === 'extremeHorizontal' || format.family === 'ultraWide');

    assert.ok(extremeFormats.length >= 6);
    for (const format of extremeFormats) {
      assert.equal(format.allowSimplified, true);
      assert.ok(format.preferredStrategies.includes('middleStrip'));
    }
  });
});
