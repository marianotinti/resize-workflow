import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertNoClientSecrets,
  getProviderAccessPolicy,
  hasDisallowedClientSecret,
} from './securityPolicy';

describe('getProviderAccessPolicy', () => {
  it('forces server-owned providers in production', () => {
    const policy = getProviderAccessPolicy({
      isProduction: true,
      enableDirectProviderMode: true,
      generationApiBaseUrl: undefined,
      googleApiKey: 'AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY',
    });

    assert.equal(policy.mode, 'serverOwned');
    assert.equal(policy.allowDirectProviderCalls, false);
    assert.equal(policy.googleApiKey, undefined);
  });

  it('allows direct provider mode only in local development', () => {
    const policy = getProviderAccessPolicy({
      isProduction: false,
      enableDirectProviderMode: true,
      generationApiBaseUrl: undefined,
      googleApiKey: 'local-dev-key',
    });

    assert.equal(policy.mode, 'directDevOnly');
    assert.equal(policy.allowDirectProviderCalls, true);
    assert.equal(policy.googleApiKey, 'local-dev-key');
  });
});

describe('hasDisallowedClientSecret', () => {
  it('detects Gemini-style API keys in client source', () => {
    assert.equal(
      hasDisallowedClientSecret("const key = 'AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY';"),
      true,
    );
  });

  it('does not flag environment variable references', () => {
    assert.equal(
      hasDisallowedClientSecret('const key = import.meta.env.VITE_GOOGLE_API_KEY;'),
      false,
    );
  });
});

describe('assertNoClientSecrets', () => {
  it('throws a useful error when a client source contains a literal secret', () => {
    assert.throws(
      () => assertNoClientSecrets('src/App.tsx', "const key = 'sk-proj-abc1234567890';"),
      /Literal provider secret found in src\/App\.tsx/,
    );
  });
});
