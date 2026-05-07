import { buildBackgroundFalInput, type BackgroundStrategy } from '../../src/features/ad-resize/domain/backgroundStrategy';
import { encodeSvgDataUrl, escapeXml } from './dataUrl';
import {
  falQueueResult,
  falQueueStatus,
  falQueueSubmit,
  type FalFetch,
} from './falClient';

export interface PreparedBackground {
  imageUrl: string;
  falRequestIds: string[];
  fallback: boolean;
  fallbackReason?: 'missing_fal_key' | 'fal_error' | 'model_not_required';
}

export interface PrepareBackgroundInput {
  sourceImageUrl: string;
  strategy: BackgroundStrategy;
  falApiKey?: string;
  maskImageUrl?: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export const prepareBackground = async (
  input: PrepareBackgroundInput,
  fetchImpl: FalFetch = fetch,
): Promise<PreparedBackground> => {
  if (!input.strategy.primaryFalEndpoint) {
    return buildFallbackBackground(input, 'model_not_required');
  }

  const falApiKey = input.falApiKey?.trim() ?? process.env.FAL_KEY?.trim() ?? '';
  if (!falApiKey) {
    return buildFallbackBackground(input, 'missing_fal_key');
  }

  try {
    const falInput = buildBackgroundFalInput(input.strategy, input.sourceImageUrl, input.maskImageUrl);
    const submitted = await falQueueSubmit(
      {
        apiKey: falApiKey,
        endpoint: falInput.endpoint,
        input: falInput.input,
      },
      fetchImpl,
    );
    await waitForFalCompletion({
      apiKey: falApiKey,
      endpoint: falInput.endpoint,
      requestId: submitted.requestId,
      pollIntervalMs: input.pollIntervalMs ?? 2_000,
      timeoutMs: input.timeoutMs ?? 120_000,
      fetchImpl,
    });
    const result = await falQueueResult({
      apiKey: falApiKey,
      endpoint: falInput.endpoint,
      requestId: submitted.requestId,
    }, fetchImpl);

    return {
      imageUrl: extractFalImageUrl(result),
      falRequestIds: [submitted.requestId],
      fallback: false,
    };
  } catch {
    return buildFallbackBackground(input, 'fal_error');
  }
};

const waitForFalCompletion = async (input: {
  apiKey: string;
  endpoint: string;
  requestId: string;
  pollIntervalMs: number;
  timeoutMs: number;
  fetchImpl: FalFetch;
}): Promise<void> => {
  const startedAt = Date.now();
  while (Date.now() - startedAt <= input.timeoutMs) {
    const status = await falQueueStatus({
      apiKey: input.apiKey,
      endpoint: input.endpoint,
      requestId: input.requestId,
    }, input.fetchImpl);
    if (status.status === 'COMPLETED') {
      return;
    }
    if (['FAILED', 'CANCELLED', 'TIMED_OUT'].includes(status.status)) {
      throw new Error(`fal.ai job ${input.requestId} ended with status ${status.status}.`);
    }
    if (input.pollIntervalMs > 0) {
      await delay(input.pollIntervalMs);
    }
  }

  throw new Error(`fal.ai job ${input.requestId} timed out after ${input.timeoutMs}ms.`);
};

const buildFallbackBackground = (
  input: PrepareBackgroundInput,
  fallbackReason: PreparedBackground['fallbackReason'],
): PreparedBackground => ({
  imageUrl: buildBackgroundFallbackDataUrl(input.sourceImageUrl, input.strategy.targetWidth, input.strategy.targetHeight),
  falRequestIds: [],
  fallback: true,
  fallbackReason,
});

const buildBackgroundFallbackDataUrl = (sourceImageUrl: string, width: number, height: number): string => {
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#f7f7f7"/>`,
    `<image href="${escapeXml(sourceImageUrl)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" opacity="0.42"/>`,
    '</svg>',
  ].join('');
  return encodeSvgDataUrl(svg);
};

const extractFalImageUrl = (response: unknown): string => {
  if (!isRecord(response)) {
    throw new Error('fal.ai result must be a JSON object.');
  }

  const images = response.images;
  if (Array.isArray(images)) {
    const image = images.find((candidate) => isRecord(candidate) && typeof candidate.url === 'string' && candidate.url.trim());
    if (isRecord(image) && typeof image.url === 'string') {
      return image.url;
    }
  }

  const image = response.image;
  if (isRecord(image) && typeof image.url === 'string' && image.url.trim()) {
    return image.url;
  }

  throw new Error('fal.ai result returned no image URL.');
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const delay = (durationMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });
