import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createComposerHttpHandler } from './httpServer';

describe('createComposerHttpHandler', () => {
  it('serves POST /composer/generate through the composer handler', async () => {
    const handler = createComposerHttpHandler({
      maxBodyBytes: 1024,
      composerHandler: async (body) => ({
        statusCode: 200,
        body: { received: body.jobId },
      }),
    });

    const response = await handler(buildRequest('/composer/generate', 'POST', JSON.stringify({ jobId: 'job-1' })));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { received: 'job-1' });
  });

  it('rejects oversized payloads and unsupported routes before invoking composer', async () => {
    let calls = 0;
    const handler = createComposerHttpHandler({
      maxBodyBytes: 5,
      composerHandler: async () => {
        calls += 1;
        return { statusCode: 200, body: {} };
      },
    });

    const tooLarge = await handler(buildRequest('/composer/generate', 'POST', JSON.stringify({ jobId: 'job-1' })));
    const notFound = await handler(buildRequest('/other', 'POST', '{}'));

    assert.equal(tooLarge.statusCode, 413);
    assert.equal(JSON.parse(tooLarge.body).error.code, 'payload_too_large');
    assert.equal(notFound.statusCode, 404);
    assert.equal(calls, 0);
  });
});

const buildRequest = (url: string, method: string, body: string) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body,
  });
