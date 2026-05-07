import { type CanvasResizeFormat, buildCanvasResizePrompt } from '../constants/canvasResizeFormats';
import { renderFinalOutputFromMaster } from '../features/ad-resize/domain/deterministicRenderer';
import { type PixelSize, chooseGenerationPlan } from '../features/ad-resize/domain/generationPlan';
import type { ImageProvider } from '../features/ad-resize/domain/providerCapabilities';

const FAL_GPT_IMAGE_EDIT_ENDPOINT = 'openai/gpt-image-2/edit';
const FAL_PROXY_BASE_URL = '/api/fal';
const DEFAULT_FAL_TIMEOUT_MS = 90_000;
const DEFAULT_GEMINI_TIMEOUT_MS = 45_000;

export interface FalEditPayloadInput {
  sourceImageUrl: string;
  format: CanvasResizeFormat;
  prompt?: string;
  imageSize: PixelSize;
}

export interface FalEditPayload {
  endpoint: typeof FAL_GPT_IMAGE_EDIT_ENDPOINT;
  body: {
    prompt: string;
    image_urls: string[];
    image_size: PixelSize;
    quality: 'low' | 'medium' | 'high';
    num_images: 1;
    output_format: 'png';
    sync_mode: false;
  };
}

interface FalImageResponse {
  images?: Array<{
    url?: string;
    width?: number | null;
    height?: number | null;
    content_type?: string;
  }>;
}

export const runWithTimeout = async <T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
};

export const getGeminiGenerationTimeoutMs = (): number => DEFAULT_GEMINI_TIMEOUT_MS;

export const shouldUseFalAsPrimaryProvider = (provider: ImageProvider): boolean => provider === 'openai';

export const buildFalEditPayload = (input: FalEditPayloadInput): FalEditPayload => ({
  endpoint: FAL_GPT_IMAGE_EDIT_ENDPOINT,
  body: {
    prompt: buildCanvasResizePrompt(
      input.format,
      [
        input.prompt,
        'Preserve every Spanish text string, logo, brand mark, offer amount, CTA and legal copy from the source creative.',
        'Use the source as a reference image, not as permission to invent new products, prices, claims or typography.',
      ]
        .filter(Boolean)
        .join('\n'),
    ),
    image_urls: [input.sourceImageUrl],
    image_size: input.imageSize,
    quality: 'low',
    num_images: 1,
    output_format: 'png',
    sync_mode: false,
  },
});

export const extractFalImageUrl = (response: FalImageResponse): string => {
  const url = response.images?.find((image) => typeof image.url === 'string' && image.url.trim())?.url;
  if (!url) {
    throw new Error('fal.ai returned no image URL.');
  }
  return url;
};

export const generateCanvasResizeFal = async (
  sourceImage: File,
  format: CanvasResizeFormat,
  userFeedback?: string,
): Promise<{ finalImage: string }> => {
  const generationPlan = chooseGenerationPlan(format);
  const sourceImageUrl = await fileToDataUrl(sourceImage);
  const payload = buildFalEditPayload({
    sourceImageUrl,
    format,
    prompt: userFeedback,
    imageSize: generationPlan.masterSize,
  });

  const response = await runWithTimeout(
    fetch(`${FAL_PROXY_BASE_URL}/${payload.endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload.body),
    }),
    DEFAULT_FAL_TIMEOUT_MS,
    'fal.ai image edit',
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`fal.ai image edit failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const imageUrl = extractFalImageUrl((await response.json()) as FalImageResponse);
  const generatedDataUrl = await fetchAsDataUrl(imageUrl);
  const finalImage = await renderFinalOutputFromMaster(generatedDataUrl, generationPlan)
    .catch(() => normalizeImageDimensions(generatedDataUrl, format));
  return { finalImage };
};

const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error || new Error('FileReader failed while reading source image.'));
    reader.readAsDataURL(file);
  });

const fetchAsDataUrl = async (url: string): Promise<string> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download fal.ai image (${response.status}).`);
  }
  const blob = await response.blob();
  return fileToDataUrl(new File([blob], 'fal-output.png', { type: blob.type || 'image/png' }));
};

const normalizeImageDimensions = (imageDataUrl: string, format: CanvasResizeFormat): Promise<string> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = format.width;
      canvas.height = format.height;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(imageDataUrl);
        return;
      }

      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, format.width, format.height);
      resolve(canvas.toDataURL('image/png', 1));
    };
    image.onerror = () => resolve(imageDataUrl);
    image.src = imageDataUrl;
  });
