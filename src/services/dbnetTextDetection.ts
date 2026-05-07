/**
 * Browser-side scene text detection via DBNet (Differentiable Binarization).
 *
 * Used as a fallback inside the text-extraction pipeline for the hard case
 * where the inpainting-diff approach fails: text whose color is so close to
 * the background that |source - cleanBg| barely registers, leaving the
 * letters with weak / patchy alpha.
 *
 * DBNet detects text by morphology (stroke width, edge structure) rather
 * than color contrast, so it nails low-contrast text where diff-based
 * methods stall. Returns a binary mask for a bbox crop — callers combine
 * it with the original RGB to produce a clean cutout that bypasses Bria.
 *
 * Implementation: lazy-loads a quantized PaddleOCR DET ONNX model via
 * @huggingface/transformers (which wraps onnxruntime-web). The model is
 * fetched from the HuggingFace CDN on first use (~5MB) and cached by the
 * browser; subsequent detections are inference-only.
 *
 * Model: Xenova/text-detection (PaddleOCR DET v4 mobile, quantized).
 * Falls back gracefully (returns null) if loading fails — caller handles.
 */

import type { RawImage as RawImageType } from '@huggingface/transformers';

interface TransformerModelOptions {
  device?: 'webgpu' | 'wasm';
  dtype?: 'q8';
}

// Lazy singleton — load only when first text-mode detection requests it.
let pipelinePromise: Promise<TextDetectorRuntime | null> | null = null;

interface TextDetectorRuntime {
  // Run inference on a RawImage and return a Float32Array probability map
  // shaped [H, W] with values in [0, 1] indicating "is this pixel text?"
  detect: (image: RawImageType) => Promise<{ probMap: Float32Array; w: number; h: number } | null>;
}

const MODEL_ID = 'Xenova/text-detection';

const buildRuntime = async (): Promise<TextDetectorRuntime | null> => {
  try {
    const tf = await import('@huggingface/transformers');
    // Configure to use WebGPU when available, fall back to WASM.
    tf.env.allowLocalModels = false;
    tf.env.useBrowserCache = true;

    // The text-detection task uses an image-segmentation pipeline shape
    // (input: image, output: probability mask). We use the lower-level
    // AutoModel + AutoProcessor route to avoid pipeline assumptions about
    // class labels and to keep memory predictable.
    const processor = await tf.AutoProcessor.from_pretrained(MODEL_ID);
    const model = await tf.AutoModel.from_pretrained(MODEL_ID, {
      device: 'webgpu',
      dtype: 'q8',
    } satisfies TransformerModelOptions).catch(async () => {
      console.warn('[dbnet] WebGPU init failed, retrying with WASM backend');
      return tf.AutoModel.from_pretrained(MODEL_ID);
    });

    return {
      detect: async (image: RawImageType) => {
        const inputs = await processor(image);
        const outputs = await model(inputs);
        // The model outputs a probability map. Shape is typically
        // [batch, 1, H, W] or [batch, H, W]. Find the float tensor.
        const tensor = outputs.logits ?? outputs.last_hidden_state ?? outputs[Object.keys(outputs)[0]];
        if (!tensor || !tensor.data) return null;
        const dims = tensor.dims as number[];
        // Find H and W from the dims
        const h = dims[dims.length - 2];
        const w = dims[dims.length - 1];
        return { probMap: tensor.data as Float32Array, w, h };
      },
    };
  } catch (e) {
    console.warn('[dbnet] failed to load text detector — falling back to diff-only pipeline:', e);
    return null;
  }
};

const getRuntime = (): Promise<TextDetectorRuntime | null> => {
  if (!pipelinePromise) pipelinePromise = buildRuntime();
  return pipelinePromise;
};

/**
 * Detect text regions inside a cropped image (provided as a data URL).
 * Returns a binary alpha mask sized to match the input image, with 255
 * where text is and 0 where bg is. Returns null if the detector failed
 * to load or produced no usable output — caller should fall back to the
 * regular pipeline in that case.
 */
export async function detectTextMask(
  cropDataUrl: string,
): Promise<{ mask: Uint8Array; w: number; h: number } | null> {
  const runtime = await getRuntime();
  if (!runtime) return null;

  try {
    const tf = await import('@huggingface/transformers');
    const image = await tf.RawImage.fromURL(cropDataUrl);
    const result = await runtime.detect(image);
    if (!result) return null;

    const { probMap, w, h } = result;

    // Threshold the probability map to binary at 0.5 (DBNet's standard
    // operating point). Convert to Uint8 alpha (0 or 255).
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < probMap.length; i++) {
      mask[i] = probMap[i] >= 0.5 ? 255 : 0;
    }
    return { mask, w, h };
  } catch (e) {
    console.warn('[dbnet] inference failed:', e);
    return null;
  }
}

/**
 * Fire-and-forget warmup. Call once early (e.g. when user opens a result)
 * to start fetching the model in parallel with their box-drawing time, so
 * the first actual detection hits a warm cache.
 */
export const warmupTextDetector = (): void => {
  void getRuntime();
};
