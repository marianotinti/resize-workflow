import type { DetectedElement, SegmentationResult, SegmentedLayer, UserBoundingBox } from '../types/layers';
import { inpaintHoles } from './inpaintingService';
import { detectTextMask } from './dbnetTextDetection';
import { buildAssetExtractionPlan } from '../features/ad-resize/domain/assetExtractionPlan';

export const FAL_BIREFNET_ENDPOINT = '/api/fal/fal-ai/birefnet/v1';

// ---------------- Helpers ----------------

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src.slice(0, 60)}...`));
    img.src = src;
  });

/**
 * Free a canvas's GPU/RAM-backed buffer immediately by zeroing its size.
 * Browsers don't always GC large canvas backing stores promptly, which can
 * pile up MB-scale memory pressure when many intermediate canvases are
 * created per layer (~5-8 per cutLayerWithMask call). Call this when done
 * with an intermediate canvas to avoid OOM on lower-end devices.
 */
const disposeCanvas = (c: HTMLCanvasElement): void => {
  c.width = 0;
  c.height = 0;
};

/**
 * Precompute the CIELAB representation of an entire image as a flat Float32
 * Array (L, a, b interleaved per pixel). Used by the edge refinement so each
 * boundary pixel can compare neighbor distances in perceptual space without
 * re-converting RGB→LAB on every lookup.
 *
 * Why LAB: RGB Euclidean distance is NOT perceptually uniform — a dark green
 * and pure black can be "farther" in RGB than two visibly different reds. In
 * dark zones / soft shadows / low-contrast edges this misleads the color
 * affinity step, producing dirty halos. CIELAB distance ≈ perceptual
 * distance, so the affinity classifier picks the visually correct group.
 *
 * Conversion: sRGB → linear RGB (gamma 2.4) → XYZ (D65 matrix) → CIELAB
 * with the standard piecewise f() function. Pure math, deterministic.
 */
const computeLabBuffer = (imgData: ImageData): Float32Array => {
  const w = imgData.width;
  const h = imgData.height;
  const total = w * h;
  const data = imgData.data;
  const lab = new Float32Array(total * 3);

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    let r = data[i] / 255;
    let g = data[i + 1] / 255;
    let b = data[i + 2] / 255;

    // sRGB → linear RGB (gamma correction)
    r = r > 0.04045 ? Math.pow((r + 0.055) / 1.055, 2.4) : r / 12.92;
    g = g > 0.04045 ? Math.pow((g + 0.055) / 1.055, 2.4) : g / 12.92;
    b = b > 0.04045 ? Math.pow((b + 0.055) / 1.055, 2.4) : b / 12.92;

    // Linear RGB → XYZ (sRGB matrix, D65)
    const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
    const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
    const z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041;

    // XYZ → LAB (D65 white point)
    const xn = x / 0.95047;
    const yn = y / 1.00000;
    const zn = z / 1.08883;
    const fx = xn > 0.008856 ? Math.pow(xn, 1 / 3) : 7.787 * xn + 16 / 116;
    const fy = yn > 0.008856 ? Math.pow(yn, 1 / 3) : 7.787 * yn + 16 / 116;
    const fz = zn > 0.008856 ? Math.pow(zn, 1 / 3) : 7.787 * zn + 16 / 116;

    const li = p * 3;
    lab[li]     = 116 * fy - 16;
    lab[li + 1] = 500 * (fx - fy);
    lab[li + 2] = 200 * (fy - fz);
  }
  return lab;
};

/**
 * Color decontamination at the boundary band.
 *
 * Observed RGB at a semi-transparent edge pixel is a mix of true foreground
 * color F and the original background B:
 *     observed = α·F + (1-α)·B
 *
 * When we paste this cutout on a NEW background, the (1-α)·B contribution
 * is still baked into the pixel's RGB — that's what produces the visible
 * "ring" of the old background around the cutout edge.
 *
 * We can recover F by sampling B from sure-outside neighbors and inverting:
 *     F = (observed − (1-α)·B) / α
 *
 * After this step, edge pixels carry only the foreground's true color, so
 * the cutout blends cleanly on any new background. Operates only on the
 * boundary band (α between ~6% and ~94%) — interior and exterior pixels
 * are left untouched.
 */
export const decontaminateBoundaryColors = (imgData: ImageData, windowRadius = 5) => {
  const w = imgData.width;
  const h = imgData.height;
  const data = imgData.data;
  const orig = new Uint8ClampedArray(data);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const baseI = (y * w + x) * 4;
      const aByte = orig[baseI + 3];
      // Restrict to the soft boundary band — interior and exterior already clean.
      if (aByte < 16 || aByte > 240) continue;
      const a = aByte / 255;

      // Estimate B = mean RGB of sure-outside neighbors in the window.
      let bgR = 0, bgG = 0, bgB = 0, bgCount = 0;
      const yMin = Math.max(0, y - windowRadius);
      const yMax = Math.min(h - 1, y + windowRadius);
      const xMin = Math.max(0, x - windowRadius);
      const xMax = Math.min(w - 1, x + windowRadius);

      for (let ny = yMin; ny <= yMax; ny++) {
        for (let nx = xMin; nx <= xMax; nx++) {
          const ni = (ny * w + nx) * 4;
          if (orig[ni + 3] < 16) {
            bgR += orig[ni];
            bgG += orig[ni + 1];
            bgB += orig[ni + 2];
            bgCount++;
          }
        }
      }

      if (bgCount === 0) continue; // no bg samples — leave pixel as-is

      const meanBgR = bgR / bgCount;
      const meanBgG = bgG / bgCount;
      const meanBgB = bgB / bgCount;
      const oneMinusA = 1 - a;

      // Prevent mathematically unstable division when alpha is very low.
      // Clamping effective alpha to 0.2 prevents extreme color branching/blooming
      // while still removing the background tint from the edge.
      const effA = Math.max(0.2, a);
      const fR = (orig[baseI] - oneMinusA * meanBgR) / effA;
      const fG = (orig[baseI + 1] - oneMinusA * meanBgG) / effA;
      const fB = (orig[baseI + 2] - oneMinusA * meanBgB) / effA;
      
      data[baseI] = fR < 0 ? 0 : fR > 255 ? 255 : fR | 0;
      data[baseI + 1] = fG < 0 ? 0 : fG > 255 ? 255 : fG | 0;
      data[baseI + 2] = fB < 0 ? 0 : fB > 255 ? 255 : fB | 0;
      // alpha untouched
    }
  }
};

/**
 * Edge-aware mask refinement using PERCEPTUAL color affinity (CIELAB) to
 * nearby pixels.
 *
 * For each "ambiguous" boundary pixel (alpha 24..232), looks at sure-inside
 * (alpha > 232) and sure-outside (alpha < 24) pixels in a small window of
 * the SAME image, then snaps alpha based on which group the current pixel
 * is perceptually closer to in CIELAB space. Acts like a simplified KNN
 * matting / guided filter — the cutout edge locks to the actual content
 * boundary in the source image instead of the rough SAM mask edge.
 *
 * Why CIELAB over RGB: RGB Euclidean distance is not perceptually uniform.
 * A dark green and pure black can sit "farther" apart in RGB than two
 * visibly distinct reds. In low-contrast edges and shadow zones this
 * misleads the affinity classifier and bakes a dirty halo into the cutout.
 * LAB Euclidean ≈ perceptual distance, so the classifier respects what the
 * eye actually sees as "closer".
 *
 * Iterations: each pass shrinks the boundary band (more pixels become
 * sure-in/sure-out). Subsequent passes operate on cleaner reference sets,
 * giving incrementally more accurate edges.
 *
 * Performance: O(iters × N_boundary × W²) + one O(N) LAB precompute.
 * ~150ms total at 2MP with W=4 and 2 iterations.
 */
export const refineMaskEdgeWithImage = (imgData: ImageData, windowRadius = 4, iterations = 1) => {
  const w = imgData.width;
  const h = imgData.height;
  const data = imgData.data;
  const lab = computeLabBuffer(imgData); // RGB doesn't change between iters

  for (let iter = 0; iter < iterations; iter++) {
    const orig = new Uint8ClampedArray(data); // snapshot alpha state for this pass

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const baseI = (y * w + x) * 4;
        const a = orig[baseI + 3];
        if (a < 24 || a > 232) continue;

        const li = (y * w + x) * 3;
        const L = lab[li];
        const aa = lab[li + 1];
        const bb = lab[li + 2];

        const yMin = Math.max(0, y - windowRadius);
        const yMax = Math.min(h - 1, y + windowRadius);
        const xMin = Math.max(0, x - windowRadius);
        const xMax = Math.min(w - 1, x + windowRadius);

        let sumIn = 0, cntIn = 0;
        let sumOut = 0, cntOut = 0;

        for (let ny = yMin; ny <= yMax; ny++) {
          for (let nx = xMin; nx <= xMax; nx++) {
            const niAlpha = (ny * w + nx) * 4 + 3;
            const na = orig[niAlpha];
            const nli = (ny * w + nx) * 3;
            const dL = lab[nli] - L;
            const da = lab[nli + 1] - aa;
            const db = lab[nli + 2] - bb;
            const dist2 = dL * dL + da * da + db * db;
            if (na > 232) {
              sumIn += dist2;
              cntIn++;
            } else if (na < 24) {
              sumOut += dist2;
              cntOut++;
            }
          }
        }

        if (cntIn === 0 || cntOut === 0) continue;

        const avgIn = sumIn / cntIn;
        const avgOut = sumOut / cntOut;
        const total = avgIn + avgOut;
        if (total <= 0) continue;

        data[baseI + 3] = Math.round((avgOut / total) * 255);
      }
    }
  }
};

/**
 * Per-component alpha hardening for text extraction.
 *
 * After the diff/smootherstep pipeline, the only remaining bg leak is what
 * connects to letters as a faint halo: a continuous ring of low-alpha
 * pixels around each glyph where Bria's VAE reconstructed photo grain
 * slightly differently than the original. Connected-component cleanup
 * can't drop them because they share a component with the actual letter.
 *
 * This pass operates per connected component:
 *   1. If the component's median alpha < `lowComponentMedian`, drop the
 *      ENTIRE component (it's all halo, no real text).
 *   2. Otherwise, drop pixels whose alpha is below `median × multiplier`
 *      — kills the halo ring within a letter component while preserving
 *      legitimate anti-aliased glyph edges (which are typically 30-90%
 *      of the core alpha).
 *
 * Defaults tuned for typical text-on-photo scenes:
 *   - lowComponentMedian = 80: components with median below this are
 *     overwhelmingly likely to be reconstruction noise rather than text.
 *   - multiplier = 0.3: drops halo at <30% of the letter core, keeps the
 *     anti-aliasing band intact.
 */
const hardenComponentAlphaByMedian = (
  imgData: ImageData,
  lowComponentMedian = 80,
  multiplier = 0.3,
) => {
  const w = imgData.width;
  const h = imgData.height;
  const data = imgData.data;
  const total = w * h;

  const bin = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    bin[p] = data[p * 4 + 3] > 0 ? 1 : 0;
  }

  const labels = new Int32Array(total);
  const components: number[][] = [];
  const stack: number[] = [];

  for (let p = 0; p < total; p++) {
    if (!bin[p] || labels[p] !== 0) continue;
    const lbl = components.length + 1;
    labels[p] = lbl;
    stack.push(p);
    const pixels: number[] = [];
    while (stack.length) {
      const q = stack.pop()!;
      pixels.push(q);
      const x = q % w;
      const y = (q - x) / w;
      if (x > 0)        { const n = q - 1; if (bin[n] && labels[n] === 0) { labels[n] = lbl; stack.push(n); } }
      if (x < w - 1)    { const n = q + 1; if (bin[n] && labels[n] === 0) { labels[n] = lbl; stack.push(n); } }
      if (y > 0)        { const n = q - w; if (bin[n] && labels[n] === 0) { labels[n] = lbl; stack.push(n); } }
      if (y < h - 1)    { const n = q + w; if (bin[n] && labels[n] === 0) { labels[n] = lbl; stack.push(n); } }
    }
    components.push(pixels);
  }

  if (components.length === 0) return;

  let droppedFull = 0;
  let droppedWeak = 0;
  for (const pixels of components) {
    if (pixels.length < 5) continue;
    // Median alpha of this component
    const alphas = new Uint8Array(pixels.length);
    for (let k = 0; k < pixels.length; k++) alphas[k] = data[pixels[k] * 4 + 3];
    const sorted = Array.from(alphas).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];

    if (median < lowComponentMedian) {
      // Whole component is halo — drop it
      for (const p of pixels) data[p * 4 + 3] = 0;
      droppedFull += pixels.length;
    } else {
      const threshold = median * multiplier;
      for (const p of pixels) {
        if (data[p * 4 + 3] < threshold) {
          data[p * 4 + 3] = 0;
          droppedWeak++;
        }
      }
    }
  }

  if (droppedFull > 0 || droppedWeak > 0) {
    console.log(`[text-extract] hardenByMedian: ${components.length} comps, dropped ${droppedFull}px (low-median) + ${droppedWeak}px (weak in component)`);
  }
};

/**
 * Drop small isolated connected components from the ALPHA channel.
 *
 * Used in text extraction to kill the background leakage that survives
 * smootherstep + hard-zero: tiny isolated blobs (~5-30 pixels) where Bria's
 * VAE reconstructs photographic texture/grain slightly differently from the
 * original. Absolute minSize threshold rather than relative-to-largest
 * because letters within a single text block can vary in size dramatically
 * (a price "$200" has digits much larger than the surrounding "m.n.").
 *
 * Threshold rationale: the smallest plausible letter glyph at typical ad
 * resolutions is ~20px (a comma or period in legal/disclaimer text). Below
 * that, any connected component is overwhelmingly likely to be background
 * leak rather than legitimate text.
 *
 * Mutates `imgData.data` alpha channel in place. RGB stays unchanged.
 */
const cleanIsolatedAlphaBlobs = (imgData: ImageData, minSize: number) => {
  const w = imgData.width;
  const h = imgData.height;
  const data = imgData.data;
  const total = w * h;

  // Build a binary mask of "kept" alpha pixels
  const bin = new Uint8Array(total);
  for (let p = 0; p < total; p++) {
    bin[p] = data[p * 4 + 3] >= 32 ? 1 : 0;
  }

  // Flood-fill 4-connected components, recording their sizes
  const labels = new Int32Array(total);
  const stack: number[] = [];
  const sizes: number[] = [];
  let nextLabel = 0;

  for (let p = 0; p < total; p++) {
    if (!bin[p] || labels[p] !== 0) continue;
    nextLabel++;
    labels[p] = nextLabel;
    stack.push(p);
    let count = 0;
    while (stack.length) {
      const q = stack.pop()!;
      count++;
      const x = q % w;
      const y = (q - x) / w;
      if (x > 0) {
        const n = q - 1;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (x < w - 1) {
        const n = q + 1;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (y > 0) {
        const n = q - w;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (y < h - 1) {
        const n = q + w;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
    }
    sizes.push(count);
  }

  if (sizes.length <= 1) return;

  // Zero alpha of any pixel whose component is below minSize
  let dropped = 0;
  for (let p = 0; p < total; p++) {
    const lbl = labels[p];
    if (lbl > 0 && sizes[lbl - 1] < minSize) {
      data[p * 4 + 3] = 0;
      dropped++;
    }
  }
  if (dropped > 0) {
    console.log(`[text-extract] cleanIsolatedAlphaBlobs: ${sizes.length} components, dropped ${dropped} px below minSize=${minSize}`);
  }
};

/**
 * Connected-component cleanup of a SAM mask: removes small disconnected blobs
 * (the "branchy" artifacts SAM sometimes emits) by keeping only components
 * whose pixel count is at least 5% of the largest component's size.
 * Mutates the alpha channel of `imgData` in place.
 */
export const cleanBranchyMask = (imgData: ImageData) => {
  const w = imgData.width;
  const h = imgData.height;
  const data = imgData.data;
  const total = w * h;

  const bin = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    bin[i] = data[i * 4] >= 64 ? 1 : 0;
  }

  const labels = new Int32Array(total);
  const sizes: number[] = [];
  const stack: number[] = [];
  let nextLabel = 0;

  for (let i = 0; i < total; i++) {
    if (!bin[i] || labels[i] !== 0) continue;
    nextLabel++;
    labels[i] = nextLabel;
    stack.push(i);
    let count = 0;
    while (stack.length) {
      const p = stack.pop()!;
      count++;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) {
        const n = p - 1;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (x < w - 1) {
        const n = p + 1;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (y > 0) {
        const n = p - w;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
      if (y < h - 1) {
        const n = p + w;
        if (bin[n] && labels[n] === 0) { labels[n] = nextLabel; stack.push(n); }
      }
    }
    sizes.push(count);
  }

  if (sizes.length <= 1) return;

  const maxSize = Math.max(...sizes);
  const minKeep = Math.max(80, Math.floor(maxSize * 0.05));

  let dropped = 0;
  for (let i = 0; i < total; i++) {
    const lbl = labels[i];
    if (lbl > 0 && sizes[lbl - 1] < minKeep) {
      data[i * 4] = 0;
      data[i * 4 + 1] = 0;
      data[i * 4 + 2] = 0;
      data[i * 4 + 3] = 0;
      dropped++;
    }
  }
  if (dropped > 0 || sizes.length > 1) {
    console.log(`[segmentation] cleanMask: ${sizes.length} components, kept those ≥${minKeep}px (max=${maxSize}, dropped ${dropped} pixels)`);
  }
};

// ---------------- SAM 3.1 inference (fal.ai) ----------------

export interface FalSamResponse {
  image?: { url: string };
  masks: Array<{ url: string; width?: number; height?: number; content_type?: string }>;
  metadata?: Array<{ index: number; score?: number; box?: [number, number, number, number] }>;
  scores?: number[];
  boxes?: Array<[number, number, number, number]>;
}

async function callSamForElement(
  imageDataUrl: string,
  element: DetectedElement,
): Promise<{ element: DetectedElement; cutoutUrl: string; crop: { x: number; y: number; w: number; h: number } } | null> {
  const bbox = element.bbox;
  
  // Enviamos imagen y bounding box a nuestra API privada en Modal
  const body = {
    image_base64: imageDataUrl,
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]]
  };

  const res = await fetch('https://studioaccounts--dco-segmentation-pipeline-segmentationmo-34ba3b.modal.run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.warn(`Modal API failed for "${element.label}" (${res.status}): ${text.slice(0, 200)}`);
    return null;
  }

  const data = await res.json();
  if (!data.cutout_base64) {
    console.warn(`Modal API returned no cutout for "${element.label}"`);
    return null;
  }

  return { element, cutoutUrl: data.cutout_base64, crop: data.crop };
}

/**
 * Run a list of async tasks with bounded concurrency. Preserves order.
 */
async function pMap<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------- Layer cutout from mask ----------------

async function processModalCutout(
  cutoutImg: HTMLImageElement,
  offsetX: number,
  offsetY: number
): Promise<{ dataUrl: string; x: number; y: number; width: number; height: number }> {
  const w = cutoutImg.naturalWidth;
  const h = cutoutImg.naturalHeight;
  
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  
  ctx.drawImage(cutoutImg, 0, 0);
  
  return extractTightCutoutFromPixels(canvas, offsetX, offsetY);
}

async function extractTightCutoutFromPixels(canvas: HTMLCanvasElement, offsetX: number, offsetY: number) {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;

  let minX = w, minY = h, maxX = 0, maxY = 0;
  let anyPixel = false;
  
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] > 0) {
      anyPixel = true;
      const idx = i / 4;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  if (!anyPixel) {
    return { dataUrl: canvas.toDataURL('image/png'), x: offsetX, y: offsetY, width: w, height: h };
  }

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW;
  outCanvas.height = cropH;
  const outCtx = outCanvas.getContext('2d')!;
  outCtx.putImageData(ctx.getImageData(minX, minY, cropW, cropH), 0, 0);

  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    x: offsetX + minX,
    y: offsetY + minY,
    width: cropW,
    height: cropH
  };
}

interface ExtractedRegion {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Extract text-like content floating on a complex photographic background by
 * computing the per-pixel diff between the original image and a Bria-Eraser
 * inpainting that filled in the entire bbox. Wherever text was, the inpainted
 * version differs from the original → diff magnitude becomes alpha.
 *
 * This sidesteps SAM's fundamental limitation with text on photo (SAM tries
 * to segment glyphs as objects, which doesn't work). The diff approach gives:
 *   - Per-glyph extraction without character recognition
 *   - Smooth anti-aliased edges (proportional to how much of the pixel was text)
 *   - Captures shadows / glows / outlines naturally
 *   - Robust to any font, language, decoration
 *
 * Optimization: batches all text boxes into a single Bria call (one mask
 * covers all text regions at once). Then computes the diff locally per box.
 */
async function extractTextsViaInpaintingDiff(
  imageDataUrl: string,
  textBoxes: UserBoundingBox[],
  sourceImg: HTMLImageElement,
): Promise<Map<string, ExtractedRegion>> {
  const results = new Map<string, ExtractedRegion>();
  if (textBoxes.length === 0) return results;

  const sw = sourceImg.naturalWidth;
  const sh = sourceImg.naturalHeight;

  // 1. Build combined mask (white = inpaint), with 5% padding around each box
  //    so Bria has context to extend the bg cleanly through each region.
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = sw;
  maskCanvas.height = sh;
  const maskCtx = maskCanvas.getContext('2d')!;
  maskCtx.fillStyle = '#000';
  maskCtx.fillRect(0, 0, sw, sh);
  maskCtx.fillStyle = '#fff';
  maskCtx.strokeStyle = '#fff';
  maskCtx.lineJoin = 'round';
  maskCtx.lineCap = 'round';
  for (const box of textBoxes) {
    const [x, y, x2, y2] = box.bbox;
    // Padding gives Bria context to extend the bg cleanly through the text
    // region. 5% works for medium-large bboxes but a tight 40px-wide caja
    // would only get 2px of pad — too little for the model to grasp the bg
    // pattern. Floor at 12px so even small text bboxes stay surrounded by
    // enough real bg to reconstruct from.
    const padX = Math.max(12, Math.round((x2 - x) * 0.05));
    const padY = Math.max(12, Math.round((y2 - y) * 0.05));
    const pad = Math.max(padX, padY);

    if (box.path && box.path.length > 0) {
      maskCtx.lineWidth = pad * 2;
      maskCtx.beginPath();
      maskCtx.moveTo(box.path[0].x, box.path[0].y);
      for (let i = 1; i < box.path.length; i++) {
        maskCtx.lineTo(box.path[i].x, box.path[i].y);
      }
      maskCtx.closePath();
      maskCtx.fill();
      maskCtx.stroke();
    } else {
      const mx0 = Math.max(0, x - padX);
      const my0 = Math.max(0, y - padY);
      const mx1 = Math.min(sw, x2 + padX);
      const my1 = Math.min(sh, y2 + padY);
      maskCtx.fillRect(mx0, my0, mx1 - mx0, my1 - my0);
    }
  }
  const maskDataUrl = maskCanvas.toDataURL('image/png');

  // 2. Single Bria Eraser call cleans all text regions at once.
  console.log(`[text-extract] Bria batch for ${textBoxes.length} text region(s)`);
  const cleanBgDataUrl = await inpaintHoles({ imageDataUrl, maskDataUrl });
  const cleanBgImg = await loadImage(cleanBgDataUrl);

  // 3. Render source and clean bg to canvases for pixel-level access.
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const srcCtx = srcCanvas.getContext('2d')!;
  srcCtx.drawImage(sourceImg, 0, 0, sw, sh);

  const cleanCanvas = document.createElement('canvas');
  cleanCanvas.width = sw;
  cleanCanvas.height = sh;
  const cleanCtx = cleanCanvas.getContext('2d')!;
  cleanCtx.drawImage(cleanBgImg, 0, 0, sw, sh);

  // 4. Per-box: compute color-channel diff, then NORMALIZE adaptively per
  //    box (min-max stretch) and apply a smootherstep S-curve.
  //
  //    Why per-box adaptive vs fixed thresholds:
  //      - Fixed thresholds (eg 24..100) fail when text contrast is low —
  //        the diff might max out at 50, leaving the alpha looking ghostly.
  //      - Min-max within the box: stretches the actual diff distribution
  //        of THIS text region into the full 0..1 range, recovering full
  //        opacity even for low-contrast text.
  //      - Smootherstep (6t⁵ − 15t⁴ + 10t³): pushes mid-range values toward
  //        0/1 even harder than smoothstep, producing crisp letters with
  //        crisp anti-aliased borders. Zero derivative at both 0 and 1 →
  //        flat plateaus that kill faint halos in the body and outside.
  //      - Noise floor (16) and percentile bounds (10th/95th) protect
  //        against amplifying inpainting reconstruction noise (Bria's VAE
  //        leaves ~5-10 units of residual diff everywhere, even where no
  //        text was — these are the "subtle halos" we want to eliminate).
  //      - Hard-zero pass after smootherstep: any alpha < 24 → 0, killing
  //        the residual halo ring entirely.
  // Thresholds in CIELAB delta-E units (perceptual color difference):
  //   dE  1-2  → barely perceptible
  //   dE  3-5  → noticeable on close inspection
  //   dE 10+   → clearly different colors
  // VAE reconstruction noise typically lands at dE 1-3, so a NOISE_FLOOR of
  // 4 protects against amplifying it. MIN_DYNAMIC_RANGE 12 ensures the box
  // has at least 12 dE between low and high bounds before stretching.
  // HARD_ZERO_THRESHOLD remains in alpha-byte units (post-smootherstep).
  const NOISE_FLOOR = 4;
  const HARD_ZERO_THRESHOLD = 32;
  const MIN_DYNAMIC_RANGE = 12;

  for (const box of textBoxes) {
    const [bx, by, bx2, by2] = box.bbox;
    const bw = Math.max(1, bx2 - bx);
    const bh = Math.max(1, by2 - by);

    const srcData = srcCtx.getImageData(bx, by, bw, bh);
    const cleanData = cleanCtx.getImageData(bx, by, bw, bh);
    const sp = srcData.data;
    const cp = cleanData.data;
    const pixelCount = bw * bh;

    // Pass 1: compute per-pixel diff magnitude in CIELAB delta-E.
    //
    // Why LAB delta-E over max-RGB-channel:
    //   - max(|dr|,|dg|,|db|) over-reacts to single-channel shifts that
    //     are visually subtle (eg. a slight green tint from the VAE) and
    //     under-reacts to balanced shifts that are very visible.
    //   - LAB Euclidean distance ≈ perceptual distance: pixels classified
    //     as "different" are pixels the eye sees as different. This makes
    //     the signal cleaner when text is similar in luminance to bg but
    //     differs in chroma, AND prevents amplifying near-imperceptible
    //     channel noise from Bria's reconstruction.
    //
    // Storage: Float32Array since dE typically ranges 0-100+ (not bytes).
    const srcLab = computeLabBuffer(srcData);
    const cleanLab = computeLabBuffer(cleanData);
    const diffs = new Float32Array(pixelCount);
    for (let p = 0; p < pixelCount; p++) {
      const li = p * 3;
      const dL = srcLab[li]     - cleanLab[li];
      const da = srcLab[li + 1] - cleanLab[li + 1];
      const db = srcLab[li + 2] - cleanLab[li + 2];
      diffs[p] = Math.sqrt(dL * dL + da * da + db * db);
    }

    // Robust min/max via 10th/95th percentile in delta-E units.
    const sorted = Float32Array.from(diffs).sort();
    const p10 = sorted[Math.floor(sorted.length * 0.10)];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const lowBound = Math.max(NOISE_FLOOR, p10);
    const highBound = Math.max(lowBound + MIN_DYNAMIC_RANGE, p95);
    const range = highBound - lowBound;

    // DBNet fallback: when text and bg are visually too similar for the diff
    // signal to separate them (raw dE gap below FALLBACK_DE_RANGE), the
    // smootherstep stretch can't recover crisp letters because the underlying
    // signal is noise-dominated. Bypass the diff entirely with a scene text
    // detector that finds glyphs by morphology (stroke width, edge structure)
    // rather than color contrast.
    const FALLBACK_DE_RANGE = 8;
    const rawRange = p95 - p10;
    let dbnetMask: Uint8Array | null = null;
    if (rawRange < FALLBACK_DE_RANGE) {
      console.log(`[text-extract] low dE range (${rawRange.toFixed(1)}) for "${box.label}" — trying DBNet fallback`);
      const cropC = document.createElement('canvas');
      cropC.width = bw;
      cropC.height = bh;
      const cropCtx = cropC.getContext('2d')!;
      cropCtx.putImageData(srcData, 0, 0);
      const cropDataUrl = cropC.toDataURL('image/png');

      const dbResult = await detectTextMask(cropDataUrl);
      if (dbResult) {
        // Resize mask to match bbox dims if needed (model has fixed input size)
        if (dbResult.w === bw && dbResult.h === bh) {
          dbnetMask = dbResult.mask;
        } else {
          const maskCanvas = document.createElement('canvas');
          maskCanvas.width = dbResult.w;
          maskCanvas.height = dbResult.h;
          const maskCtx = maskCanvas.getContext('2d')!;
          const tmp = new ImageData(dbResult.w, dbResult.h);
          for (let k = 0; k < dbResult.mask.length; k++) {
            const v = dbResult.mask[k];
            tmp.data[k * 4]     = v;
            tmp.data[k * 4 + 1] = v;
            tmp.data[k * 4 + 2] = v;
            tmp.data[k * 4 + 3] = 255;
          }
          maskCtx.putImageData(tmp, 0, 0);
          const resizeC = document.createElement('canvas');
          resizeC.width = bw;
          resizeC.height = bh;
          const rctx = resizeC.getContext('2d')!;
          rctx.imageSmoothingEnabled = true;
          rctx.imageSmoothingQuality = 'high';
          rctx.drawImage(maskCanvas, 0, 0, bw, bh);
          const resized = rctx.getImageData(0, 0, bw, bh);
          dbnetMask = new Uint8Array(bw * bh);
          for (let k = 0; k < bw * bh; k++) {
            dbnetMask[k] = resized.data[k * 4] >= 128 ? 255 : 0;
          }
        }
      }
    }

    // Pass 2: alpha computation. Two paths depending on whether DBNet
    // produced a usable mask.
    if (dbnetMask) {
      // DBNet path: binary mask drives alpha. We still run the
      // decontamination math (the binary mask has hard edges, so this is
      // only relevant if the mask has any partial-alpha edge AA from
      // resize-resampling — which it shouldn't after the >=128 threshold
      // above, but kept for safety).
      for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
        sp[i + 3] = dbnetMask[p];
      }
    } else {
      // Standard diff path: stretch + smootherstep + hard-zero → alpha,
      // plus color decontamination using cleanBg as exact B.
      for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
        const d = diffs[p];
        let t = (d - lowBound) / range;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const smooth = t * t * t * (t * (t * 6 - 15) + 10);
        let alpha = Math.round(smooth * 255);
        if (alpha < HARD_ZERO_THRESHOLD) alpha = 0;
        sp[i + 3] = alpha;

        // Decontaminate RGB on the soft boundary band using cleanBg as B
        if (alpha > 16 && alpha < 240) {
          const a = alpha / 255;
          const inv = 1 - a;
          const fR = (sp[i] - inv * cp[i]) / a;
          const fG = (sp[i + 1] - inv * cp[i + 1]) / a;
          const fB = (sp[i + 2] - inv * cp[i + 2]) / a;
          sp[i]     = fR < 0 ? 0 : fR > 255 ? 255 : fR | 0;
          sp[i + 1] = fG < 0 ? 0 : fG > 255 ? 255 : fG | 0;
          sp[i + 2] = fB < 0 ? 0 : fB > 255 ? 255 : fB | 0;
        }
      }
    }

    // Apply lasso mask to strictly bound the diff (if lasso was drawn).
    // This prevents noise or adjacent letters outside the user's freehand
    // selection from bleeding into the final cutout.
    if (box.path && box.path.length > 0) {
      const pathCanvas = document.createElement('canvas');
      pathCanvas.width = bw;
      pathCanvas.height = bh;
      const pathCtx = pathCanvas.getContext('2d')!;
      pathCtx.fillStyle = '#fff';
      pathCtx.beginPath();
      pathCtx.moveTo(box.path[0].x - bx, box.path[0].y - by);
      for (let k = 1; k < box.path.length; k++) {
        pathCtx.lineTo(box.path[k].x - bx, box.path[k].y - by);
      }
      pathCtx.closePath();
      pathCtx.fill();
      const pathData = pathCtx.getImageData(0, 0, bw, bh).data;
      
      for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
        if (pathData[i] === 0) {
          sp[i + 3] = 0; // force transparent outside lasso
        }
      }
      disposeCanvas(pathCanvas);
    }

    // Pass 3: drop small isolated alpha blobs (background leakage between
    // letters from imperfect VAE reconstruction). minSize=20 catches the
    // typical 5-15 px noise blobs while preserving the smallest legitimate
    // glyphs (commas, periods in legal text).
    cleanIsolatedAlphaBlobs(srcData, 20);

    // Pass 3b: per-component median hardening — kills the connected halo
    // ring around letters that the isolated-blobs cleanup can't catch
    // (because the halo shares a component with the actual letter).
    hardenComponentAlphaByMedian(srcData, 80, 0.3);

    // Pass 4: compute tight bbox over the cleaned alpha.
    let minX = bw, minY = bh, maxX = 0, maxY = 0;
    let any = false;
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      if (sp[i + 3] > 0) {
        any = true;
        const lx = p % bw;
        const ly = (p - lx) / bw;
        if (lx < minX) minX = lx;
        if (ly < minY) minY = ly;
        if (lx > maxX) maxX = lx;
        if (ly > maxY) maxY = ly;
      }
    }

    if (!any) {
      console.warn(`[text-extract] empty diff for "${box.label}" — text may match bg color too closely`);
      continue;
    }

    const tightW = maxX - minX + 1;
    const tightH = maxY - minY + 1;

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = bw;
    tempCanvas.height = bh;
    const tempCtx = tempCanvas.getContext('2d')!;
    tempCtx.putImageData(srcData, 0, 0);

    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = tightW;
    finalCanvas.height = tightH;
    const finalCtx = finalCanvas.getContext('2d')!;
    finalCtx.drawImage(tempCanvas, minX, minY, tightW, tightH, 0, 0, tightW, tightH);

    results.set(box.id, {
      dataUrl: finalCanvas.toDataURL('image/png'),
      x: bx + minX,
      y: by + minY,
      width: tightW,
      height: tightH,
    });

    disposeCanvas(tempCanvas);
    disposeCanvas(finalCanvas);
  }

  // Free the full-size intermediates allocated outside the per-box loop.
  disposeCanvas(maskCanvas);
  disposeCanvas(srcCanvas);
  disposeCanvas(cleanCanvas);

  return results;
}

/**
 * Rectangular crop of the source image at the element's bbox — no model, no
 * alpha mask. Used as a default and as a fallback whenever a model-based path
 * fails so the user never ends up with a missing layer.
 */
export function cutLayerRectangular(
  sourceImg: HTMLImageElement,
  bbox: [number, number, number, number],
): { dataUrl: string; x: number; y: number; width: number; height: number } {
  const [x, y, x2, y2] = bbox;
  const w = Math.max(1, x2 - x);
  const h = Math.max(1, y2 - y);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceImg, x, y, w, h, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/png'), x, y, width: w, height: h };
}

// ---------------- User-driven flow ----------------

/**
 * Segment using user-drawn bounding boxes. Each box is processed according to
 * its mode: 'shaped' calls SAM 3.1 with text+box prompts; 'text' uses the
 * inpainting-diff pipeline (with DBNet fallback for low-contrast cases).
 * Layers are returned in the order the user drew them.
 */
export async function segmentFromUserBoxes(
  imageDataUrl: string,
  userBoxes: UserBoundingBox[],
): Promise<SegmentationResult> {
  const sourceImg = await loadImage(imageDataUrl);
  const sourceWidth = sourceImg.naturalWidth;
  const sourceHeight = sourceImg.naturalHeight;

  console.log(`[segmentation] User boxes: ${userBoxes.length} (source ${sourceWidth}x${sourceHeight})`);

  if (userBoxes.length === 0) {
    return { sourceImageDataUrl: imageDataUrl, sourceWidth, sourceHeight, layers: [] };
  }

  const extractionPlan = buildAssetExtractionPlan(userBoxes);
  console.log('[segmentation] Asset preservation plan:', extractionPlan.map((asset) => ({
    label: asset.label,
    role: asset.role,
    preservation: asset.preservation,
  })));

  // Batch all text-mode boxes through a single Bria Eraser call, then
  // diff-extract per box. Saves N-1 inpainting calls if there are N boxes.
  const textBoxes = userBoxes.filter((b) => b.mode === 'text');
  let textResults = new Map<string, ExtractedRegion>();
  if (textBoxes.length > 0) {
    try {
      textResults = await extractTextsViaInpaintingDiff(imageDataUrl, textBoxes, sourceImg);
      console.log(`[segmentation] Text mode produced ${textResults.size}/${textBoxes.length} extractions`);
    } catch (e) {
      console.warn('[segmentation] text extraction batch failed, will fall back to rect:', e);
    }
  }

  // Pre-allocate to preserve user-defined order in the layers panel.
  const layers: (SegmentedLayer | null)[] = new Array(userBoxes.length).fill(null);

  const buildLayer = (cut: ExtractedRegion, ub: UserBoundingBox, idPrefix: string, idx: number): SegmentedLayer => {
    const plannedAsset = extractionPlan.find((asset) => asset.id === ub.id);
    return {
      id: `${idPrefix}-${ub.id}`,
      label: ub.label,
      role: plannedAsset?.role,
      preservation: plannedAsset?.preservation,
      imageDataUrl: cut.dataUrl,
      x: cut.x,
      y: cut.y,
      width: cut.width,
      height: cut.height,
      transform: { x: cut.x, y: cut.y, scaleX: 1, scaleY: 1, rotation: 0 },
      zIndex: idx,
      visible: true,
    };
  };

  // Build per-box jobs without starting them, then run with bounded concurrency.
  const jobs = userBoxes.map((ub, idx) => async () => {
    const doFallback = async (idPrefix: string) => {
      const bbox = ub.bbox;
      const bx = Math.max(0, bbox[0]);
      const by = Math.max(0, bbox[1]);
      const bw = bbox[2] - bbox[0];
      const bh = bbox[3] - bbox[1];
      const c = document.createElement('canvas');
      c.width = bw;
      c.height = bh;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(sourceImg, bx, by, bw, bh, 0, 0, bw, bh);
      
      const dataUrl = c.toDataURL('image/png');
      layers[idx] = buildLayer({ dataUrl, x: bx, y: by, width: bw, height: bh }, ub, idPrefix, idx);
    };

    if (ub.mode === 'text') {
      const result = textResults.get(ub.id);
      if (result) {
        layers[idx] = buildLayer(result, ub, `layer-${ub.mode}`, idx);
      } else {
        console.warn(`[segmentation] ${ub.mode} mode failed for "${ub.label}", falling back to polygon`);
        await doFallback('layer-fallback');
      }
      return;
    }

    // Shaped: SAM 3.1 Adaptive bounding box mask + ViTMatte
    const element: DetectedElement = { label: ub.label, bbox: ub.bbox };
    try {
      const samResult = await callSamForElement(imageDataUrl, element);
      if (!samResult) {
        console.warn(`[segmentation] Modal API failed for "${ub.label}", falling back to polygon.`);
        await doFallback('layer-fallback');
        return;
      }
      const cutoutImg = await loadImage(samResult.cutoutUrl);
      const cut = await processModalCutout(cutoutImg, samResult.crop.x, samResult.crop.y);
      layers[idx] = buildLayer(cut, ub, 'layer-shaped', idx);
    } catch (e) {
      console.warn(`[segmentation] Modal API error for "${ub.label}":`, e);
      await doFallback('layer-fallback');
    }
  });

  // Cap concurrent Alpha Matting calls at 5.
  await pMap(jobs, 5, (job) => job());

  return {
    sourceImageDataUrl: imageDataUrl,
    sourceWidth,
    sourceHeight,
    layers: layers.filter((l): l is SegmentedLayer => l !== null),
  };
}
