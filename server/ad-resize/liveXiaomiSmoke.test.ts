import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getLiveXiaomiSmokeConfig } from './liveXiaomiSmoke';

describe('getLiveXiaomiSmokeConfig', () => {
  it('reports every missing live credential without exposing secrets', () => {
    const config = getLiveXiaomiSmokeConfig({});

    assert.equal(config.ready, false);
    assert.deepEqual(config.missing, [
      'AWS_REGION',
      'AD_RESIZE_ARTIFACT_BUCKET',
      'FAL_KEY',
      'RUNPOD_API_KEY',
      'RUNPOD_ENDPOINT_ID',
    ]);
    assert.equal(JSON.stringify(config).includes('secret'), false);
  });
});
