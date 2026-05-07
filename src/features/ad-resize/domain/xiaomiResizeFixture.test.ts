import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CANVAS_RESIZE_FORMATS } from './adFormats';
import { XIAOMI_RESIZE_FIXTURE } from './xiaomiResizeFixture';

describe('XIAOMI_RESIZE_FIXTURE', () => {
  it('defines canonical assisted boxes and expected text for all target formats', () => {
    assert.equal(XIAOMI_RESIZE_FIXTURE.sourceSize.width, 1024);
    assert.equal(XIAOMI_RESIZE_FIXTURE.sourceSize.height, 1024);
    assert.equal(XIAOMI_RESIZE_FIXTURE.formats.length, CANVAS_RESIZE_FORMATS.length);
    assert.deepEqual(
      XIAOMI_RESIZE_FIXTURE.assistedBoxes.map((box) => box.id),
      ['xiaomi_product', 'exito_logo', 'main_headline', 'price_claim', 'shipping_cta', 'bottom_claim', 'legal_copy'],
    );
    assert.deepEqual(XIAOMI_RESIZE_FIXTURE.expectedTextFragments, [
      'Xiaomi Redmi Note',
      '15 Pro 5G',
      "$1'149.900",
      'Envio gratis',
      'Este juega fijo',
    ]);
  });
});
