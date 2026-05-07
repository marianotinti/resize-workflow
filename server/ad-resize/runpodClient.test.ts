import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildRunPodRequest, pollRunPodJobStatus, runpodJob, runpodJobAndWait } from './runpodClient';

describe('buildRunPodRequest', () => {
  it('wraps worker input for an async RunPod queue request', () => {
    const request = buildRunPodRequest({
      endpointId: 'cv-endpoint',
      apiKey: 'secret',
      mode: 'async',
      input: { operation: 'segment_product', job_id: 'resize_001' },
    });

    assert.equal(request.url, 'https://api.runpod.ai/v2/cv-endpoint/run');
    assert.equal(request.init.method, 'POST');
    assert.deepEqual(request.init.headers, {
      authorization: 'Bearer secret',
      'content-type': 'application/json',
    });
    assert.equal(
      request.init.body,
      JSON.stringify({ input: { operation: 'segment_product', job_id: 'resize_001' } }),
    );
  });

  it('uses runsync for synchronous jobs', () => {
    const request = buildRunPodRequest({
      endpointId: 'cv-endpoint',
      apiKey: 'secret',
      mode: 'sync',
      input: {
        operation: 'qa_output',
        job_id: 'resize_qa',
        artifact_urls: ['s3://bucket/jobs/resize_qa/output.png'],
      },
    });

    assert.equal(request.url, 'https://api.runpod.ai/v2/cv-endpoint/runsync');
  });
});

describe('runpodJob', () => {
  it('returns the parsed RunPod response through an injected server-side fetch', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = async (url: string, init: RequestInit): Promise<Response> => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'job-123', status: 'IN_QUEUE' }), { status: 200 });
    };

    const result = await runpodJob(
      {
        endpointId: 'cv-endpoint',
        apiKey: 'secret',
        mode: 'async',
        input: { operation: 'analyze_image' },
      },
      fakeFetch,
    );

    assert.deepEqual(result, { id: 'job-123', status: 'IN_QUEUE' });
    assert.equal(calls[0].url, 'https://api.runpod.ai/v2/cv-endpoint/run');
  });

  it('rejects missing server-owned credentials before calling fetch', async () => {
    await assert.rejects(
      () =>
        runpodJob({
          endpointId: '',
          apiKey: '',
          mode: 'async',
          input: { operation: 'analyze_image' },
        }),
      /RunPod endpointId and apiKey are required/,
    );
  });

  it('includes status and response text when RunPod returns a failed response', async () => {
    const fakeFetch = async (): Promise<Response> =>
      new Response('model unavailable', { status: 503 });

    await assert.rejects(
      () =>
        runpodJob(
          {
            endpointId: 'cv-endpoint',
            apiKey: 'secret',
            mode: 'async',
            input: { operation: 'analyze_image', job_id: 'resize_001' },
          },
          fakeFetch,
        ),
      /RunPod request failed \(503\): model unavailable/,
    );
  });
});

describe('pollRunPodJobStatus', () => {
  it('polls a queued RunPod job and returns normalized completed output', async () => {
    const calls: string[] = [];
    const fakeFetch = async (url: string): Promise<Response> => {
      calls.push(url);
      if (calls.length === 1) {
        return Response.json({ id: 'runpod-job-1', status: 'IN_PROGRESS' });
      }
      return Response.json({
        id: 'runpod-job-1',
        status: 'COMPLETED',
        output: { status: 'completed', outputs: { cutout_url: 's3://bucket/cutout.png' } },
      });
    };

    const result = await pollRunPodJobStatus(
      {
        endpointId: 'cv-endpoint',
        apiKey: 'secret',
        jobId: 'runpod-job-1',
        pollIntervalMs: 0,
        timeoutMs: 1000,
      },
      fakeFetch,
    );

    assert.equal(result.runpodJobId, 'runpod-job-1');
    assert.equal(result.status, 'COMPLETED');
    assert.deepEqual(result.output, { status: 'completed', outputs: { cutout_url: 's3://bucket/cutout.png' } });
    assert.deepEqual(calls, [
      'https://api.runpod.ai/v2/cv-endpoint/status/runpod-job-1',
      'https://api.runpod.ai/v2/cv-endpoint/status/runpod-job-1',
    ]);
  });
});

describe('runpodJobAndWait', () => {
  it('submits async jobs and waits for their completed output', async () => {
    const fakeFetch = async (url: string): Promise<Response> => {
      if (url.endsWith('/run')) {
        return Response.json({ id: 'runpod-job-2', status: 'IN_QUEUE' });
      }
      return Response.json({
        id: 'runpod-job-2',
        status: 'COMPLETED',
        output: { status: 'completed', assets: [] },
      });
    };

    const result = await runpodJobAndWait(
      {
        endpointId: 'cv-endpoint',
        apiKey: 'secret',
        mode: 'async',
        input: { operation: 'extract_assets', job_id: 'assets' },
      },
      { pollIntervalMs: 0, timeoutMs: 1000 },
      fakeFetch,
    );

    assert.equal(result.runpodJobId, 'runpod-job-2');
    assert.deepEqual(result.output, { status: 'completed', assets: [] });
  });
});
