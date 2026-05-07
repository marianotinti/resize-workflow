import type { CanvasResizeFormat } from '../domain/adFormats';
import type { GenerationPlan } from '../domain/generationPlan';
import type { OutputMetadata } from '../domain/outputQuality';
import type { UserBoundingBox } from '../../../types/layers';

export interface GenerateCreativeRequest {
  sourceImageBase64: string;
  sourceMimeType: string;
  originalName: string;
  format: CanvasResizeFormat;
  plan: GenerationPlan;
  userFeedback?: string;
}

export interface GenerateCreativeResponse {
  finalImage: string;
  metadata?: OutputMetadata;
}

export interface GenerateComposerJobRequest {
  sourceImageBase64: string;
  sourceMimeType: string;
  originalName: string;
  formats: CanvasResizeFormat[];
  assistedBoxes: UserBoundingBox[];
  sourceSize: { width: number; height: number };
}

export interface GenerateComposerJobResponse {
  jobId: string;
  status: 'completed' | 'needs_review';
  outputs: Array<{
    formatId: string;
    status: 'passed' | 'failed';
    finalImage: string;
    falRequestIds: string[];
  }>;
  manifest: {
    jobId: string;
    originalName: string;
    outputs: Array<{
      formatId: string;
      status: 'passed' | 'failed';
      falRequestIds: string[];
    }>;
  };
  missingCriticalRoles: string[];
}

export const fileToBase64Payload = async (file: File): Promise<{ base64: string; mimeType: string }> => {
  const buffer = await file.arrayBuffer();
  const base64 = btoa(
    new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), ''),
  );
  return { base64, mimeType: file.type || 'image/jpeg' };
};

export const generateCreativeViaBackend = async (
  baseUrl: string,
  request: GenerateCreativeRequest,
): Promise<GenerateCreativeResponse> => {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Generation backend failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const data = await response.json() as Partial<GenerateCreativeResponse>;
  if (!data.finalImage) {
    throw new Error('Generation backend returned no finalImage.');
  }
  return data as GenerateCreativeResponse;
};

export const generateComposerJobViaBackend = async (
  baseUrl: string,
  request: GenerateComposerJobRequest,
): Promise<GenerateComposerJobResponse> => {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/composer/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Composer backend failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const data = await response.json() as Partial<GenerateComposerJobResponse>;
  if (!data.jobId || !Array.isArray(data.outputs)) {
    throw new Error('Composer backend returned an invalid job response.');
  }
  return data as GenerateComposerJobResponse;
};
