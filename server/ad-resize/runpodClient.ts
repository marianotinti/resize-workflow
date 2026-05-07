export type RunPodJobMode = 'async' | 'sync';

export type RunPodOperation =
  | 'analyze_image'
  | 'segment_product'
  | 'extract_assets'
  | 'clean_background'
  | 'qa_output';

export interface RunPodWorkerInput {
  operation: RunPodOperation;
  job_id?: string;
  image_url?: string;
  output_prefix?: string;
  bbox?: [number, number, number, number];
  targets?: string[];
  artifact_urls?: string[];
}

export interface RunPodJobRequest<TInput extends RunPodWorkerInput> {
  endpointId: string;
  apiKey: string;
  mode: RunPodJobMode;
  input: TInput;
}

export interface RunPodJobStatusRequest {
  endpointId: string;
  apiKey: string;
  jobId: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface RunPodCompletedJob<TOutput = unknown> {
  runpodJobId: string;
  status: string;
  output: TOutput;
}

export interface BuiltRunPodRequest {
  url: string;
  init: RequestInit;
}

export type RunPodFetch = (url: string, init: RequestInit) => Promise<Response>;

const RUNPOD_API_BASE_URL = 'https://api.runpod.ai/v2';

const requireServerOwnedConfig = (endpointId: string, apiKey: string): void => {
  if (!endpointId.trim() || !apiKey.trim()) {
    throw new Error('RunPod endpointId and apiKey are required for server-owned CV jobs.');
  }
};

export const buildRunPodRequest = <TInput extends RunPodWorkerInput>(
  request: RunPodJobRequest<TInput>,
): BuiltRunPodRequest => {
  requireServerOwnedConfig(request.endpointId, request.apiKey);

  const operationPath = request.mode === 'sync' ? 'runsync' : 'run';

  return {
    url: `${RUNPOD_API_BASE_URL}/${request.endpointId}/${operationPath}`,
    init: {
      method: 'POST',
      headers: {
        authorization: `Bearer ${request.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ input: request.input }),
    },
  };
};

export const buildRunPodStatusRequest = (request: Omit<RunPodJobStatusRequest, 'pollIntervalMs' | 'timeoutMs'>): BuiltRunPodRequest => {
  requireServerOwnedConfig(request.endpointId, request.apiKey);
  const jobId = request.jobId.trim();
  if (!jobId) {
    throw new Error('RunPod jobId is required for status polling.');
  }

  return {
    url: `${RUNPOD_API_BASE_URL}/${request.endpointId}/status/${encodeURIComponent(jobId)}`,
    init: {
      method: 'GET',
      headers: {
        authorization: `Bearer ${request.apiKey}`,
        'content-type': 'application/json',
      },
    },
  };
};

export const runpodJob = async <TInput extends RunPodWorkerInput, TOutput = unknown>(
  request: RunPodJobRequest<TInput>,
  fetchImpl: RunPodFetch = fetch,
): Promise<TOutput> => {
  const { url, init } = buildRunPodRequest(request);
  const response = await fetchImpl(url, init);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`RunPod request failed (${response.status}): ${text.slice(0, 300)}`);
  }

  return response.json() as Promise<TOutput>;
};

export const pollRunPodJobStatus = async <TOutput = unknown>(
  request: RunPodJobStatusRequest,
  fetchImpl: RunPodFetch = fetch,
): Promise<RunPodCompletedJob<TOutput>> => {
  const timeoutMs = request.timeoutMs ?? 120_000;
  const pollIntervalMs = request.pollIntervalMs ?? 2_000;
  const startedAt = Date.now();

  while (Date.now() - startedAt <= timeoutMs) {
    const statusResponse = await runpodStatusOnce<TOutput>(request, fetchImpl);
    if (statusResponse.status === 'COMPLETED') {
      return statusResponse;
    }
    if (statusResponse.status === 'FAILED' || statusResponse.status === 'CANCELLED' || statusResponse.status === 'TIMED_OUT') {
      throw new Error(`RunPod job ${statusResponse.runpodJobId} ended with status ${statusResponse.status}.`);
    }
    if (pollIntervalMs > 0) {
      await delay(pollIntervalMs);
    }
  }

  throw new Error(`RunPod job ${request.jobId} timed out after ${timeoutMs}ms.`);
};

export const runpodJobAndWait = async <TInput extends RunPodWorkerInput, TOutput = unknown>(
  request: RunPodJobRequest<TInput>,
  polling: Pick<RunPodJobStatusRequest, 'pollIntervalMs' | 'timeoutMs'> = {},
  fetchImpl: RunPodFetch = fetch,
): Promise<RunPodCompletedJob<TOutput>> => {
  const submitted = await runpodJob<TInput, { id?: string; status?: string; output?: TOutput }>(request, fetchImpl);
  if (request.mode === 'sync') {
    return normalizeRunPodStatus<TOutput>(submitted);
  }
  if (!submitted.id) {
    throw new Error('RunPod async submit returned no job id.');
  }

  return pollRunPodJobStatus<TOutput>(
    {
      endpointId: request.endpointId,
      apiKey: request.apiKey,
      jobId: submitted.id,
      ...polling,
    },
    fetchImpl,
  );
};

const runpodStatusOnce = async <TOutput>(
  request: RunPodJobStatusRequest,
  fetchImpl: RunPodFetch,
): Promise<RunPodCompletedJob<TOutput>> => {
  const { url, init } = buildRunPodStatusRequest(request);
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`RunPod status request failed (${response.status}): ${text.slice(0, 300)}`);
  }

  return normalizeRunPodStatus<TOutput>(await response.json());
};

const normalizeRunPodStatus = <TOutput>(payload: { id?: string; status?: string; output?: TOutput }): RunPodCompletedJob<TOutput> => {
  if (!payload.id) {
    throw new Error('RunPod response returned no job id.');
  }
  if (!payload.status) {
    throw new Error('RunPod response returned no status.');
  }
  if (payload.status === 'COMPLETED' && payload.output === undefined) {
    throw new Error('RunPod completed response returned no output.');
  }

  return {
    runpodJobId: payload.id,
    status: payload.status,
    output: payload.output as TOutput,
  };
};

const delay = (durationMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });
