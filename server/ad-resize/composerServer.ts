import { runComposerJob, type ComposerJobRequest } from './composerService';
import { extractAssistedAssets } from './assistedAssetExtractor';
import { renderLayeredPngOutput } from './pngRenderer';
import { prepareBackground } from './backgroundPreparation';

export interface ComposerHttpResponse {
  statusCode: number;
  body: any;
}

export const handleComposerGenerateRequest = async (body: unknown): Promise<ComposerHttpResponse> => {
  const validation = parseComposerRequest(body);
  if (!validation.valid) {
    return {
      statusCode: 400,
      body: {
        error: {
          code: 'invalid_composer_request',
          message: validation.message,
        },
      },
    };
  }

  const sourceDataUrl = `data:${validation.request.sourceMimeType};base64,${validation.request.sourceImageBase64}`;
  const assets = await extractAssistedAssets({
    jobId: validation.request.jobId,
    sourceDataUrl,
    sourceSize: validation.request.sourceSize,
    boxes: validation.request.assistedBoxes,
  });
  const assetSources = Object.fromEntries(assets.map((asset) => [asset.id, asset.sourceUrl]));

  const result = await runComposerJob(
    {
      ...validation.request,
      assistedAssetSources: assetSources,
    },
    {
      uploadSource: async () => sourceDataUrl,
      prepareBackground: ({ sourceImageUrl, strategy }) => prepareBackground({ sourceImageUrl, strategy }),
      render: renderLayeredPngOutput,
    },
  );

  return { statusCode: 200, body: result };
};

const parseComposerRequest = (body: unknown): { valid: true; request: ComposerJobRequest } | { valid: false; message: string } => {
  if (!isRecord(body)) {
    return { valid: false, message: 'Composer request body must be an object.' };
  }

  if (!hasText(body.sourceImageBase64) || !hasText(body.sourceMimeType) || !hasText(body.originalName)) {
    return { valid: false, message: 'sourceImageBase64, sourceMimeType and originalName are required.' };
  }
  if (!Array.isArray(body.formats) || body.formats.length === 0) {
    return { valid: false, message: 'formats must contain at least one target format.' };
  }
  if (!Array.isArray(body.assistedBoxes) || body.assistedBoxes.length === 0) {
    return { valid: false, message: 'assistedBoxes must contain at least one assisted box.' };
  }
  if (!isRecord(body.sourceSize) || !isFiniteNumber(body.sourceSize.width) || !isFiniteNumber(body.sourceSize.height)) {
    return { valid: false, message: 'sourceSize width and height are required.' };
  }

  return {
    valid: true,
    request: {
      jobId: hasText(body.jobId) ? body.jobId : `composer_${Date.now()}`,
      originalName: body.originalName,
      sourceImageBase64: body.sourceImageBase64,
      sourceMimeType: body.sourceMimeType,
      formats: body.formats as ComposerJobRequest['formats'],
      assistedBoxes: body.assistedBoxes as ComposerJobRequest['assistedBoxes'],
      sourceSize: { width: body.sourceSize.width, height: body.sourceSize.height },
    },
  };
};

const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
