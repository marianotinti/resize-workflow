export const FAL_MODEL_ENDPOINTS = {
  backgroundRemove: 'fal-ai/bria/background/remove',
  textRemoval: 'fal-ai/image-editing/text-removal',
  objectRemoval: 'fal-ai/object-removal',
  gptImageEdit: 'openai/gpt-image-2/edit',
  samImage: 'fal-ai/sam-3/image',
} as const;

export type FalModelEndpoint = (typeof FAL_MODEL_ENDPOINTS)[keyof typeof FAL_MODEL_ENDPOINTS];
export type FalQueueAction = 'submit' | 'status' | 'result';
export type FalFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface FalQueueRequestInput {
  apiKey: string;
  action: FalQueueAction;
  endpoint: string;
  body?: unknown;
  requestId?: string;
}

export interface BuiltFalQueueRequest {
  url: string;
  init: RequestInit;
}

export interface FalQueueSubmitInput {
  apiKey: string;
  endpoint: string;
  input: Record<string, unknown>;
  webhookUrl?: string;
}

export interface FalQueuedRequest {
  requestId: string;
  statusUrl?: string;
}

export interface FalQueueStatusInput {
  apiKey: string;
  endpoint: string;
  requestId: string;
}

export interface FalQueueStatus {
  status: string;
  logs?: unknown;
}

const FAL_QUEUE_BASE_URL = 'https://queue.fal.run';
const ALLOWED_ENDPOINTS = new Set<string>(Object.values(FAL_MODEL_ENDPOINTS));

export const requireFalApiKey = (apiKey: string): string => {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('FAL_KEY is required for server-owned fal.ai jobs.');
  }
  return trimmed;
};

export const requireAllowedFalEndpoint = (endpoint: string): FalModelEndpoint => {
  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    throw new Error(`fal.ai endpoint is not allowed: ${endpoint}`);
  }
  return endpoint as FalModelEndpoint;
};

export const buildFalQueueRequest = (input: FalQueueRequestInput): BuiltFalQueueRequest => {
  const apiKey = requireFalApiKey(input.apiKey);
  const endpoint = requireAllowedFalEndpoint(input.endpoint);
  const headers = {
    authorization: `Key ${apiKey}`,
    'content-type': 'application/json',
  };

  if (input.action === 'submit') {
    return {
      url: `${FAL_QUEUE_BASE_URL}/${endpoint}`,
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify(input.body ?? {}),
      },
    };
  }

  const requestId = requireRequestId(input.requestId);
  return {
    url: `${FAL_QUEUE_BASE_URL}/${endpoint}/requests/${requestId}${input.action === 'status' ? '/status' : ''}`,
    init: {
      method: 'GET',
      headers,
    },
  };
};

export const falQueueSubmit = async (
  input: FalQueueSubmitInput,
  fetchImpl: FalFetch = fetch,
): Promise<FalQueuedRequest> => {
  const body = {
    input: input.input,
    ...(input.webhookUrl ? { webhookUrl: input.webhookUrl } : {}),
  };
  const data = await runFalQueueJson(
    buildFalQueueRequest({
      apiKey: input.apiKey,
      action: 'submit',
      endpoint: input.endpoint,
      body,
    }),
    fetchImpl,
  );

  const requestId = readString(data, 'request_id') ?? readString(data, 'requestId');
  if (!requestId) {
    throw new Error('fal.ai queue submit returned no request_id.');
  }

  return {
    requestId,
    statusUrl: readString(data, 'status_url') ?? readString(data, 'statusUrl'),
  };
};

export const falQueueStatus = async (
  input: FalQueueStatusInput,
  fetchImpl: FalFetch = fetch,
): Promise<FalQueueStatus> => {
  const data = await runFalQueueJson(
    buildFalQueueRequest({
      apiKey: input.apiKey,
      action: 'status',
      endpoint: input.endpoint,
      requestId: input.requestId,
    }),
    fetchImpl,
  );

  const status = readString(data, 'status');
  if (!status) {
    throw new Error('fal.ai queue status returned no status.');
  }
  return { status, logs: data.logs };
};

export const falQueueResult = async <TResult = unknown>(
  input: FalQueueStatusInput,
  fetchImpl: FalFetch = fetch,
): Promise<TResult> =>
  runFalQueueJson(
    buildFalQueueRequest({
      apiKey: input.apiKey,
      action: 'result',
      endpoint: input.endpoint,
      requestId: input.requestId,
    }),
    fetchImpl,
  ) as Promise<TResult>;

const runFalQueueJson = async (
  request: BuiltFalQueueRequest,
  fetchImpl: FalFetch,
): Promise<Record<string, unknown>> => {
  const response = await fetchImpl(request.url, request.init);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`fal.ai request failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  if (!isRecord(data)) {
    throw new Error('fal.ai response must be a JSON object.');
  }
  return data;
};

const requireRequestId = (requestId: string | undefined): string => {
  const trimmed = requestId?.trim();
  if (!trimmed) {
    throw new Error('fal.ai requestId is required for queued status/result requests.');
  }
  return encodeURIComponent(trimmed);
};

const readString = (value: Record<string, unknown>, key: string): string | undefined => {
  const field = value[key];
  return typeof field === 'string' && field.trim() ? field.trim() : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
