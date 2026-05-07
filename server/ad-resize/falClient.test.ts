import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  FAL_MODEL_ENDPOINTS,
  buildFalQueueRequest,
  falQueueResult,
  falQueueStatus,
  falQueueSubmit,
  requireAllowedFalEndpoint,
  requireFalApiKey,
} from './falClient';

describe('requireAllowedFalEndpoint', () => {
  it('accepts only composer model endpoints from the allowlist', () => {
    assert.equal(requireAllowedFalEndpoint(FAL_MODEL_ENDPOINTS.textRemoval), FAL_MODEL_ENDPOINTS.textRemoval);
    assert.throws(
      () => requireAllowedFalEndpoint('fal-ai/unsafe-model'),
      /fal.ai endpoint is not allowed: fal-ai\/unsafe-model/,
    );
  });
});

describe('requireFalApiKey', () => {
  it('rejects missing server-owned credentials before building requests', () => {
    assert.throws(() => requireFalApiKey(''), /FAL_KEY is required/);
    assert.equal(requireFalApiKey(' key-value '), 'key-value');
  });
});

describe('buildFalQueueRequest', () => {
  it('builds submit requests with server-owned auth and queue URL', () => {
    const request = buildFalQueueRequest({
      apiKey: 'fal-secret',
      action: 'submit',
      endpoint: FAL_MODEL_ENDPOINTS.gptImageEdit,
      body: { input: { prompt: 'extend background' } },
    });

    assert.equal(request.url, 'https://queue.fal.run/openai/gpt-image-2/edit');
    assert.equal(request.init.method, 'POST');
    assert.deepEqual(request.init.headers, {
      authorization: 'Key fal-secret',
      'content-type': 'application/json',
    });
    assert.equal(request.init.body, JSON.stringify({ input: { prompt: 'extend background' } }));
  });

  it('builds status and result requests for a queued job', () => {
    const status = buildFalQueueRequest({
      apiKey: 'fal-secret',
      action: 'status',
      endpoint: FAL_MODEL_ENDPOINTS.backgroundRemove,
      requestId: 'req_123',
    });
    const result = buildFalQueueRequest({
      apiKey: 'fal-secret',
      action: 'result',
      endpoint: FAL_MODEL_ENDPOINTS.backgroundRemove,
      requestId: 'req_123',
    });

    assert.equal(status.url, 'https://queue.fal.run/fal-ai/bria/background/remove/requests/req_123/status');
    assert.equal(result.url, 'https://queue.fal.run/fal-ai/bria/background/remove/requests/req_123');
    assert.equal(status.init.method, 'GET');
    assert.equal(result.init.method, 'GET');
  });
});

describe('fal queue helpers', () => {
  it('submits, checks status and reads results through an injected fetch', async () => {
    const calls: string[] = [];
    const fakeFetch = async (url: string): Promise<Response> => {
      calls.push(url);
      if (url.endsWith('/status')) {
        return Response.json({ status: 'COMPLETED' });
      }
      if (url.endsWith('/requests/req_123')) {
        return Response.json({ images: [{ url: 'https://fal.media/output.png' }] });
      }
      return Response.json({ request_id: 'req_123', status_url: 'https://queue.fal.run/status/req_123' });
    };

    const submitted = await falQueueSubmit(
      {
        apiKey: 'fal-secret',
        endpoint: FAL_MODEL_ENDPOINTS.textRemoval,
        input: { image_url: 'https://assets.example/source.png' },
      },
      fakeFetch,
    );
    const status = await falQueueStatus(
      {
        apiKey: 'fal-secret',
        endpoint: FAL_MODEL_ENDPOINTS.textRemoval,
        requestId: submitted.requestId,
      },
      fakeFetch,
    );
    const result = await falQueueResult(
      {
        apiKey: 'fal-secret',
        endpoint: FAL_MODEL_ENDPOINTS.textRemoval,
        requestId: submitted.requestId,
      },
      fakeFetch,
    );

    assert.equal(submitted.requestId, 'req_123');
    assert.equal(status.status, 'COMPLETED');
    assert.deepEqual(result, { images: [{ url: 'https://fal.media/output.png' }] });
    assert.equal(calls.length, 3);
  });

  it('includes response status and text when fal returns an error', async () => {
    const fakeFetch = async (): Promise<Response> => new Response('quota exceeded', { status: 429 });

    await assert.rejects(
      () =>
        falQueueSubmit(
          {
            apiKey: 'fal-secret',
            endpoint: FAL_MODEL_ENDPOINTS.objectRemoval,
            input: { image_url: 'https://assets.example/source.png', prompt: 'text' },
          },
          fakeFetch,
        ),
      /fal.ai request failed \(429\): quota exceeded/,
    );
  });
});
