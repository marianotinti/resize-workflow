import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Image as KImage, Transformer } from 'react-konva';
import type Konva from 'konva';
import { Eye, EyeOff, Trash, ChevronUp, ChevronDown, Download, RotateCcw, X, Loader2, Sparkles, Check, AlertCircle } from 'lucide-react';
import type { SegmentationResult, SegmentedLayer } from '../types/layers';
import { inpaintHoles } from '../services/inpaintingService';

interface LayersEditorProps {
  segmentation: SegmentationResult;
  onClose: () => void;
  /** Called when the user accepts a regenerated final composite. */
  onCommit?: (newImageDataUrl: string) => void;
  /** Optional safezone overlay (per-format guide) shown above the stage. */
  safezoneUrl?: string;
  /** Format label, used in the safezone toggle title. */
  formatLabel?: string;
}

const TRANSFORM_EPS = 0.5;

/**
 * Has the user moved/scaled/rotated this layer relative to its original cut?
 */
const layerHasMoved = (l: SegmentedLayer): boolean => {
  const t = l.transform;
  return (
    Math.abs(t.x - l.x) > TRANSFORM_EPS ||
    Math.abs(t.y - l.y) > TRANSFORM_EPS ||
    Math.abs(t.scaleX - 1) > 0.01 ||
    Math.abs(t.scaleY - 1) > 0.01 ||
    Math.abs(t.rotation) > 0.5
  );
};

/**
 * Build a black mask with white rectangles over the original positions of
 * every layer that needs the background filled — i.e. layers that the user
 * deleted, hid, or moved/scaled/rotated. Layers still in their original
 * spot are NOT painted, since their pixels are still correctly placed in
 * the source image.
 *
 * White = inpaint (Bria convention), black = preserve.
 */
function computeHoleMaskDataUrl(
  originalLayers: SegmentedLayer[],
  currentLayers: SegmentedLayer[],
  width: number,
  height: number,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  const currentById = new Map(currentLayers.map((l) => [l.id, l]));

  ctx.fillStyle = '#fff';
  for (const orig of originalLayers) {
    const current = currentById.get(orig.id);
    const wasDeleted = !current;
    const wasHidden = current ? !current.visible : false;
    const wasMoved = current ? layerHasMoved(current) : false;

    if (wasDeleted || wasHidden || wasMoved) {
      // Use a massive 48px padding so Bria has enough context to erase
      // not just the object, but its entire ambient/drop shadow too.
      const pad = 48;
      ctx.fillRect(
        orig.x - pad,
        orig.y - pad,
        orig.width + pad * 2,
        orig.height + pad * 2
      );
    }
  }

  // Apply a blur to create a feathered gradient for the transition
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = width;
  blurCanvas.height = height;
  const blurCtx = blurCanvas.getContext('2d')!;
  blurCtx.filter = 'blur(24px)';
  blurCtx.drawImage(canvas, 0, 0);

  const dataUrl = blurCanvas.toDataURL('image/png');
  // Free the canvas backing buffer immediately
  canvas.width = 0;
  canvas.height = 0;
  blurCanvas.width = 0;
  blurCanvas.height = 0;
  return dataUrl;
}

const loadHtmlImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for compositing'));
    img.src = src;
  });

/**
 * Render the final composite on a native canvas at full source resolution.
 *
 * Uses **reverse compositing** to preserve original pixel fidelity:
 *  - Bria Eraser is a VAE-based model that re-encodes EVERY pixel of the
 *    image, even outside the requested mask. So if we used Bria's output
 *    directly as the bg, untouched regions would lose subtle detail and
 *    pick up tiny color shifts from the VAE.
 *  - Instead, we composite the bg pixel-wise: where the hole mask is white
 *    (regions that need fill), take Bria's inpainted pixel; where the mask
 *    is black (regions we never asked to change), keep the ORIGINAL pixel
 *    untouched. Result: zero VAE artifacts in non-hole regions.
 *  - Then we paint every visible layer on top with its current transform.
 *
 * Mirrors Konva's transform behavior: rotation/scale around top-left
 * origin (Konva default offsetX/Y = 0).
 */
async function composeFinal(
  originalImageDataUrl: string,
  inpaintedBgDataUrl: string,
  holeMaskDataUrl: string,
  layers: SegmentedLayer[],
  width: number,
  height: number,
): Promise<string> {
  // 1. Build pristine bg = original where mask is black, inpainted where white.
  const original = await loadHtmlImage(originalImageDataUrl);
  const inpainted = await loadHtmlImage(inpaintedBgDataUrl);
  const mask = await loadHtmlImage(holeMaskDataUrl);

  const origCanvas = document.createElement('canvas');
  origCanvas.width = width;
  origCanvas.height = height;
  const origCtx = origCanvas.getContext('2d')!;
  origCtx.drawImage(original, 0, 0, width, height);
  const origData = origCtx.getImageData(0, 0, width, height);

  const inpCanvas = document.createElement('canvas');
  inpCanvas.width = width;
  inpCanvas.height = height;
  const inpCtx = inpCanvas.getContext('2d')!;
  inpCtx.drawImage(inpainted, 0, 0, width, height);
  const inpData = inpCtx.getImageData(0, 0, width, height);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = maskCanvas.getContext('2d')!;
  maskCtx.drawImage(mask, 0, 0, width, height);
  const maskData = maskCtx.getImageData(0, 0, width, height);

  // Pixel-wise soft merge (feathering) using the blurred mask's red channel.
  // This smoothly blends Bria's inpainted pixels with the original untouched
  // pixels across the 16px blurred boundary, eliminating any visible "scar" or
  // sharp transition where the hole was filled.
  const od = origData.data;
  const ind = inpData.data;
  const md = maskData.data;
  for (let i = 0; i < od.length; i += 4) {
    const alpha = md[i] / 255; // Red channel (mask is grayscale)
    if (alpha > 0) {
      const inv = 1 - alpha;
      od[i]     = ind[i] * alpha + od[i] * inv;
      od[i + 1] = ind[i + 1] * alpha + od[i + 1] * inv;
      od[i + 2] = ind[i + 2] * alpha + od[i + 2] * inv;
      // Alpha channel remains 255
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.putImageData(origData, 0, 0);

  // 2. Draw each visible layer on top with its current transform.
  const sortedVisible = [...layers]
    .filter((l) => l.visible)
    .sort((a, b) => a.zIndex - b.zIndex);

  for (const l of sortedVisible) {
    const img = await loadHtmlImage(l.imageDataUrl);
    ctx.save();
    ctx.translate(l.transform.x, l.transform.y);
    ctx.rotate((l.transform.rotation * Math.PI) / 180);
    ctx.scale(l.transform.scaleX, l.transform.scaleY);
    ctx.drawImage(img, 0, 0, l.width, l.height);
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL('image/png');

  // Free all 4 full-size canvas buffers used in this composition (each
  // can be 8MB+ at high source resolution). Without this they sit in GPU
  // memory until GC, which can starve repeated commits on lower-end devices.
  origCanvas.width = 0; origCanvas.height = 0;
  inpCanvas.width = 0; inpCanvas.height = 0;
  maskCanvas.width = 0; maskCanvas.height = 0;
  canvas.width = 0; canvas.height = 0;

  return dataUrl;
}

/**
 * Loads an HTMLImageElement from a data URL or remote URL and returns it
 * once available. Re-runs when src changes. Returns null while loading
 * or if src is empty/undefined.
 */
function useHtmlImage(src: string | undefined | null): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) {
      queueMicrotask(() => setImg(null));
      return;
    }
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => setImg(i);
    i.src = src;
    return () => { i.onload = null; };
  }, [src]);
  return img;
}

interface EditableLayerNodeProps {
  layer: SegmentedLayer;
  onSelect: () => void;
  onChange: (updates: Partial<SegmentedLayer['transform']>) => void;
  registerRef: (id: string, node: Konva.Image | null) => void;
}

/**
 * Renders a single layer's image. Selection visuals (Transformer) live in a
 * separate Konva layer in the parent so they can sit ABOVE the safezone
 * overlay without being covered by it. The parent attaches the Transformer
 * via direct node refs (registered through `registerRef`) for reliability.
 */
const EditableLayerNode: React.FC<EditableLayerNodeProps> = ({ layer, onSelect, onChange, registerRef }) => {
  const img = useHtmlImage(layer.imageDataUrl);
  const shapeRef = useRef<Konva.Image>(null);

  // Register/unregister the underlying Konva node so the parent's Transformer
  // can attach to it without relying on stage.findOne lookups.
  const handleRef = (node: Konva.Image | null) => {
    shapeRef.current = node;
    registerRef(layer.id, node);
  };

  // Cleanup on unmount: drop our entry from the parent's ref map.
  useEffect(() => {
    return () => registerRef(layer.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.id]);

  if (!img) return null;

  return (
    <KImage
      ref={handleRef}
      image={img}
      x={layer.transform.x}
      y={layer.transform.y}
      scaleX={layer.transform.scaleX}
      scaleY={layer.transform.scaleY}
      rotation={layer.transform.rotation}
      width={layer.width}
      height={layer.height}
      visible={layer.visible}
      draggable
      onClick={onSelect}
      onTap={onSelect}
      onDragEnd={(e) => onChange({ x: e.target.x(), y: e.target.y() })}
      onTransformEnd={() => {
        const node = shapeRef.current;
        if (!node) return;
        onChange({
          x: node.x(),
          y: node.y(),
          scaleX: node.scaleX(),
          scaleY: node.scaleY(),
          rotation: node.rotation(),
        });
      }}
    />
  );
};

const LayersEditor: React.FC<LayersEditorProps> = ({ segmentation, onClose, onCommit, safezoneUrl, formatLabel }) => {
  const [layers, setLayers] = useState<SegmentedLayer[]>(() =>
    [...segmentation.layers].sort((a, b) => a.zIndex - b.zIndex)
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showBackdrop, setShowBackdrop] = useState(true);
  const [backdropOpacity, setBackdropOpacity] = useState(0.25);
  const [exporting, setExporting] = useState(false);
  const [keepRatio, setKeepRatio] = useState(true);
  const [showSafezone, setShowSafezone] = useState(false);
  const [safezoneOpacity, setSafezoneOpacity] = useState(0.55);

  // Final-version generation pipeline state
  type FinalizePhase = 'idle' | 'inpainting' | 'compositing' | 'preview';
  const [finalizePhase, setFinalizePhase] = useState<FinalizePhase>('idle');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);

  const handleGenerateFinal = async () => {
    setFinalizeError(null);
    try {
      const movedCount = layers.filter(layerHasMoved).length;
      const deletedCount = segmentation.layers.length - layers.length;
      const hiddenCount = layers.filter((l) => !l.visible).length;
      if (movedCount + deletedCount + hiddenCount === 0) {
        setFinalizeError('No moviste ningún elemento aún. Movés/ocultás/eliminás capas y después generás la versión final.');
        return;
      }

      setFinalizePhase('inpainting');
      const maskDataUrl = computeHoleMaskDataUrl(
        segmentation.layers,
        layers,
        segmentation.sourceWidth,
        segmentation.sourceHeight,
      );
      const inpaintedBg = await inpaintHoles({
        imageDataUrl: segmentation.sourceImageDataUrl,
        maskDataUrl,
      });

      setFinalizePhase('compositing');
      const composite = await composeFinal(
        segmentation.sourceImageDataUrl,
        inpaintedBg,
        maskDataUrl,
        layers,
        segmentation.sourceWidth,
        segmentation.sourceHeight,
      );

      setPreviewDataUrl(composite);
      setFinalizePhase('preview');
    } catch (e: unknown) {
      console.error('[finalize] failed:', e);
      setFinalizeError(e instanceof Error ? e.message : 'Error generando la versión final.');
      setFinalizePhase('idle');
    }
  };

  const handleAcceptFinal = () => {
    if (previewDataUrl && onCommit) {
      onCommit(previewDataUrl);
    }
    setPreviewDataUrl(null);
    setFinalizePhase('idle');
    onClose();
  };

  const handleDiscardFinal = () => {
    setPreviewDataUrl(null);
    setFinalizePhase('idle');
  };

  // Keyboard shortcuts: arrows nudge, shift+arrow = bigger step, delete removes,
  // escape deselects, R rotates 90°, [ ] adjust z-order. Skipped when an input
  // is focused so numeric editing in the side panel still works normally.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (!selectedId && !['Escape'].includes(e.key)) return;

      if (e.key === 'Escape') {
        setSelectedId(null);
        return;
      }
      if (!selectedId) return;

      const step = e.shiftKey ? 10 : 1;
      const layer = layers.find((l) => l.id === selectedId);
      if (!layer) return;

      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          updateLayerTransform(selectedId, { x: layer.transform.x - step });
          break;
        case 'ArrowRight':
          e.preventDefault();
          updateLayerTransform(selectedId, { x: layer.transform.x + step });
          break;
        case 'ArrowUp':
          e.preventDefault();
          updateLayerTransform(selectedId, { y: layer.transform.y - step });
          break;
        case 'ArrowDown':
          e.preventDefault();
          updateLayerTransform(selectedId, { y: layer.transform.y + step });
          break;
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          deleteLayer(selectedId);
          break;
        case 'r':
        case 'R': {
          e.preventDefault();
          const next = (layer.transform.rotation + (e.shiftKey ? -90 : 90)) % 360;
          updateLayerTransform(selectedId, { rotation: next });
          break;
        }
        case ']':
          e.preventDefault();
          moveLayer(selectedId, 'up');
          break;
        case '[':
          e.preventDefault();
          moveLayer(selectedId, 'down');
          break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedId, layers]);

  const stageRef = useRef<Konva.Stage>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const nodeRefs = useRef<Map<string, Konva.Image>>(new Map());
  const [stageSize, setStageSize] = useState({ width: 1, height: 1, scale: 1 });

  const backdrop = useHtmlImage(segmentation.sourceImageDataUrl);
  const safezoneImg = useHtmlImage(showSafezone ? safezoneUrl : null);

  const registerNodeRef = (id: string, node: Konva.Image | null) => {
    if (node) nodeRefs.current.set(id, node);
    else nodeRefs.current.delete(id);
  };

  // Attach the Transformer (which lives in its own layer above safezone) to
  // the currently-selected node, looked up directly via the refs map.
  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;
    const node = selectedId ? nodeRefs.current.get(selectedId) : null;
    tr.nodes(node ? [node] : []);
    tr.getLayer()?.batchDraw();
  }, [selectedId, layers]);

  // Fit the stage to the container while preserving the source aspect ratio.
  useEffect(() => {
    const compute = () => {
      const el = containerRef.current;
      if (!el) return;
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      const padding = 32;
      const availW = Math.max(100, cw - padding * 2);
      const availH = Math.max(100, ch - padding * 2);
      const scale = Math.min(availW / segmentation.sourceWidth, availH / segmentation.sourceHeight, 1);
      setStageSize({
        width: segmentation.sourceWidth * scale,
        height: segmentation.sourceHeight * scale,
        scale,
      });
    };
    compute();
    const ro = new ResizeObserver(compute);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [segmentation.sourceWidth, segmentation.sourceHeight]);

  const updateLayerTransform = (id: string, updates: Partial<SegmentedLayer['transform']>) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === id ? { ...l, transform: { ...l.transform, ...updates } } : l))
    );
  };

  const toggleVisible = (id: string) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)));
  };

  const deleteLayer = (id: string) => {
    setLayers((prev) => prev.filter((l) => l.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const moveLayer = (id: string, direction: 'up' | 'down') => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      if (idx < 0) return prev;
      const target = direction === 'up' ? idx + 1 : idx - 1;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next.map((l, i) => ({ ...l, zIndex: i }));
    });
  };

  const resetAll = () => {
    setLayers((prev) =>
      prev.map((l) => ({
        ...l,
        visible: true,
        transform: { x: l.x, y: l.y, scaleX: 1, scaleY: 1, rotation: 0 },
      }))
    );
    setSelectedId(null);
  };

  const exportPng = async () => {
    if (!stageRef.current) return;
    setExporting(true);
    try {
      // Re-render at full source resolution to get a high-quality export
      const stage = stageRef.current;
      const prevScale = stage.scale();
      stage.scale({ x: 1, y: 1 });
      stage.size({ width: segmentation.sourceWidth, height: segmentation.sourceHeight });
      stage.draw();

      const dataUrl = stage.toDataURL({
        mimeType: 'image/png',
        pixelRatio: 1,
      });

      // Restore display state
      stage.scale(prevScale);
      stage.size({ width: stageSize.width, height: stageSize.height });
      stage.draw();

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `recomposed-${Date.now()}.png`;
      link.click();
    } finally {
      setExporting(false);
    }
  };

  const sortedLayers = useMemo(() => layers, [layers]);

  return (
    <div className="fixed inset-0 z-50 bg-[#000000] flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between py-6 px-12 border-b border-[#33333326] shrink-0">
        <div className="flex flex-col gap-1">
          <h2 className="text-[24px] font-bold font-manrope text-white">Editor de Capas</h2>
          <p className="text-[#8a8a8a] font-inter text-sm">
            {segmentation.layers.length} elementos detectados — arrastrá, escalá y rotá libremente
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={resetAll}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#141414] border border-[#33333326] text-[#8a8a8a] hover:text-white hover:bg-[#1f1f1f] transition-colors cursor-pointer"
            title="Restaurar posiciones originales"
          >
            <RotateCcw className="w-4 h-4" />
            <span className="text-[12px] font-bold uppercase tracking-wider">Reset</span>
          </button>
          <button
            onClick={exportPng}
            disabled={exporting}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#141414] border border-[#33333326] text-[#8a8a8a] hover:text-white hover:bg-[#1f1f1f] transition-colors cursor-pointer disabled:opacity-50"
            title="Exportar el lienzo actual como PNG plano"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span className="text-[12px] font-bold uppercase tracking-wider">Exportar</span>
          </button>
          <button
            onClick={handleGenerateFinal}
            disabled={finalizePhase !== 'idle'}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#ceabff] to-[#a371f7] text-black font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            title="Rellenar los huecos dejados por las capas movidas y generar una nueva versión limpia"
          >
            <Sparkles className="w-4 h-4" />
            <span className="text-[12px] font-bold uppercase tracking-wider">Generar Versión Final</span>
          </button>
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-[#141414] border border-[#33333326] flex items-center justify-center hover:bg-[#1f1f1f] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 flex min-h-0">
        {/* Stage area */}
        <div
          ref={containerRef}
          className="flex-1 flex items-center justify-center p-8 bg-[#0a0a0a] relative overflow-hidden"
          onMouseDown={(e) => {
            // Click on background → deselect
            if (e.target === e.currentTarget) setSelectedId(null);
          }}
        >
          <div
            className="relative shadow-2xl"
            style={{
              width: stageSize.width,
              height: stageSize.height,
              backgroundImage:
                'linear-gradient(45deg, #1a1a1a 25%, transparent 25%), linear-gradient(-45deg, #1a1a1a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1a1a1a 75%), linear-gradient(-45deg, transparent 75%, #1a1a1a 75%)',
              backgroundSize: '20px 20px',
              backgroundPosition: '0 0, 0 10px, 10px -10px, 10px 0px',
              backgroundColor: '#141414',
            }}
          >
            <Stage
              ref={stageRef}
              width={stageSize.width}
              height={stageSize.height}
              scaleX={stageSize.scale}
              scaleY={stageSize.scale}
              onMouseDown={(e) => {
                if (e.target === e.target.getStage()) setSelectedId(null);
              }}
            >
              {/* Backdrop (semi-transparent reference of the original) */}
              {showBackdrop && backdrop && (
                <Layer listening={false}>
                  <KImage
                    image={backdrop}
                    width={segmentation.sourceWidth}
                    height={segmentation.sourceHeight}
                    opacity={backdropOpacity}
                  />
                </Layer>
              )}
              {/* Editable layers (images only — handles render in the top layer below) */}
              <Layer>
                {sortedLayers.map((l) => (
                  <EditableLayerNode
                    key={l.id}
                    layer={l}
                    onSelect={() => setSelectedId(l.id)}
                    onChange={(updates) => updateLayerTransform(l.id, updates)}
                    registerRef={registerNodeRef}
                  />
                ))}
              </Layer>

              {/* Safezone — Konva layer above editable images so guides are
                  drawn on top of layer content. Always-rendered so the layer
                  ordering in the Stage stays stable as the toggle changes. */}
              <Layer listening={false}>
                {showSafezone && safezoneImg && (
                  <KImage
                    image={safezoneImg}
                    width={segmentation.sourceWidth}
                    height={segmentation.sourceHeight}
                    opacity={safezoneOpacity}
                  />
                )}
              </Layer>

              {/* Transformer — its own top layer so resize/rotate handles
                  always sit above the safezone. Konva renders Transformer
                  anchors in absolute pixels (NOT scaled with the stage), so
                  we set fixed sizes for consistent visual feedback. */}
              <Layer>
                <Transformer
                  ref={transformerRef}
                  rotateEnabled
                  flipEnabled={false}
                  keepRatio={keepRatio}
                  rotationSnaps={[0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270, 285, 300, 315, 330, 345]}
                  rotationSnapTolerance={4}
                  borderStroke="#CEABFF"
                  borderStrokeWidth={2}
                  borderDash={[6, 4]}
                  anchorStroke="#CEABFF"
                  anchorFill="#0a0a0a"
                  anchorSize={14}
                  anchorCornerRadius={3}
                  anchorStrokeWidth={2}
                  rotateAnchorOffset={32}
                  enabledAnchors={
                    keepRatio
                      ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
                      : ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right', 'top-center', 'bottom-center']
                  }
                  boundBoxFunc={(oldBox, newBox) => {
                    if (newBox.width < 12 || newBox.height < 12) return oldBox;
                    return newBox;
                  }}
                />
              </Layer>
            </Stage>
          </div>
        </div>

        {/* Layers panel */}
        <div className="w-[300px] shrink-0 border-l border-[#33333326] bg-[#101010] flex flex-col">
          <div className="p-4 border-b border-[#33333326] flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">Original como referencia</span>
              <button
                onClick={() => setShowBackdrop((s) => !s)}
                className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  showBackdrop ? 'bg-[#CEABFF] text-black' : 'bg-[#141414] text-[#8a8a8a] border border-[#33333326]'
                }`}
              >
                {showBackdrop ? 'On' : 'Off'}
              </button>
            </div>
            {showBackdrop && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={backdropOpacity}
                onChange={(e) => setBackdropOpacity(parseFloat(e.target.value))}
                className="w-full"
              />
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">Bloquear proporción</span>
              <button
                onClick={() => setKeepRatio((s) => !s)}
                className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  keepRatio ? 'bg-[#CEABFF] text-black' : 'bg-[#141414] text-[#8a8a8a] border border-[#33333326]'
                }`}
                title="Cuando está activo, los handles de los lados se ocultan y los de las esquinas mantienen el aspect ratio"
              >
                {keepRatio ? 'On' : 'Off'}
              </button>
            </div>

            {safezoneUrl && (
              <>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">
                    Safezone {formatLabel ? `(${formatLabel})` : ''}
                  </span>
                  <button
                    onClick={() => setShowSafezone((s) => !s)}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-colors ${
                      showSafezone ? 'bg-[#CEABFF] text-black' : 'bg-[#141414] text-[#8a8a8a] border border-[#33333326]'
                    }`}
                    title="Ver guía de zonas seguras del formato sobre el lienzo"
                  >
                    {showSafezone ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    {showSafezone ? 'On' : 'Off'}
                  </button>
                </div>
                {showSafezone && (
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={safezoneOpacity}
                    onChange={(e) => setSafezoneOpacity(parseFloat(e.target.value))}
                    className="w-full accent-[#CEABFF]"
                    title="Opacidad de la safezone"
                  />
                )}
              </>
            )}
          </div>

          {/* Inspector for the currently-selected layer */}
          {(() => {
            const selected = layers.find((l) => l.id === selectedId);
            if (!selected) return null;
            const t = selected.transform;
            const effW = Math.round(selected.width * t.scaleX);
            const effH = Math.round(selected.height * t.scaleY);
            const setNumeric = (updates: Partial<SegmentedLayer['transform']>) => updateLayerTransform(selected.id, updates);
            const fieldClass = 'w-full bg-[#0a0a0a] border border-[#33333326] rounded px-2 py-1.5 text-[12px] text-white outline-none focus:border-[#CEABFF]';
            return (
              <div className="px-4 py-3 border-b border-[#33333326] bg-[#0d0d0d] flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[#CEABFF] text-[10px] font-bold uppercase tracking-wider">Selección</span>
                  <button
                    onClick={() => setNumeric({ x: selected.x, y: selected.y, scaleX: 1, scaleY: 1, rotation: 0 })}
                    className="text-[10px] font-bold uppercase tracking-wider text-[#8a8a8a] hover:text-white px-2 py-0.5 rounded border border-[#33333326] hover:bg-[#1a1a1a]"
                    title="Restablecer transform de esta capa"
                  >
                    Reset
                  </button>
                </div>
                <span className="text-[11px] text-white font-medium truncate -mt-1">{selected.label}</span>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider">X</span>
                    <input
                      type="number"
                      value={Math.round(t.x)}
                      onChange={(e) => setNumeric({ x: parseFloat(e.target.value) || 0 })}
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider">Y</span>
                    <input
                      type="number"
                      value={Math.round(t.y)}
                      onChange={(e) => setNumeric({ y: parseFloat(e.target.value) || 0 })}
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider">Ancho</span>
                    <input
                      type="number"
                      min={1}
                      value={effW}
                      onChange={(e) => {
                        const w = Math.max(1, parseFloat(e.target.value) || 1);
                        const newScaleX = w / selected.width;
                        if (keepRatio) {
                          setNumeric({ scaleX: newScaleX, scaleY: newScaleX });
                        } else {
                          setNumeric({ scaleX: newScaleX });
                        }
                      }}
                      className={fieldClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider">Alto</span>
                    <input
                      type="number"
                      min={1}
                      value={effH}
                      onChange={(e) => {
                        const h = Math.max(1, parseFloat(e.target.value) || 1);
                        const newScaleY = h / selected.height;
                        if (keepRatio) {
                          setNumeric({ scaleX: newScaleY, scaleY: newScaleY });
                        } else {
                          setNumeric({ scaleY: newScaleY });
                        }
                      }}
                      className={fieldClass}
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider">Rotación</span>
                    <span className="text-[#8a8a8a] text-[10px] font-mono">{Math.round(t.rotation)}°</span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={t.rotation}
                    onChange={(e) => setNumeric({ rotation: parseFloat(e.target.value) })}
                    className="w-full accent-[#CEABFF]"
                  />
                </label>
              </div>
            );
          })()}

          <div className="flex-1 overflow-y-auto p-2">
            <div className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider px-2 py-2">
              Capas ({sortedLayers.length})
            </div>
            {[...sortedLayers].reverse().map((l) => {
              const isSelected = selectedId === l.id;
              return (
                <div
                  key={l.id}
                  onClick={() => setSelectedId(l.id)}
                  className={`group flex items-center gap-2 p-2 rounded-md cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#1f1430] border border-[#CEABFF]' : 'hover:bg-[#1a1a1a] border border-transparent'
                  }`}
                >
                  <div
                    className="w-10 h-10 shrink-0 rounded border border-[#33333326] bg-[#0a0a0a]"
                    style={{
                      backgroundImage: `url(${l.imageDataUrl})`,
                      backgroundSize: 'contain',
                      backgroundPosition: 'center',
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                  <span className="flex-1 text-[12px] text-white font-medium truncate">{l.label}</span>
                  <button
                    onClick={(e) => { e.stopPropagation(); moveLayer(l.id, 'up'); }}
                    className="p-1 hover:bg-white/10 rounded text-[#8a8a8a] hover:text-white"
                    title="Subir"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); moveLayer(l.id, 'down'); }}
                    className="p-1 hover:bg-white/10 rounded text-[#8a8a8a] hover:text-white"
                    title="Bajar"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleVisible(l.id); }}
                    className="p-1 hover:bg-white/10 rounded text-[#8a8a8a] hover:text-white"
                    title={l.visible ? 'Ocultar' : 'Mostrar'}
                  >
                    {l.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); deleteLayer(l.id); }}
                    className="p-1 hover:bg-red-500/20 rounded text-[#8a8a8a] hover:text-red-400"
                    title="Eliminar"
                  >
                    <Trash className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
            {sortedLayers.length === 0 && (
              <div className="text-[#555] text-[12px] text-center py-8 px-4">
                No quedan capas. Cerrá y reintentá la segmentación.
              </div>
            )}
          </div>

          <div className="px-4 py-3 border-t border-[#33333326] bg-[#0a0a0a]">
            <div className="text-[#8a8a8a] text-[9px] font-bold uppercase tracking-wider mb-1.5">Atajos</div>
            <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 text-[10px] text-[#8a8a8a]">
              <kbd className="bg-[#1a1a1a] px-1.5 py-0.5 rounded border border-[#33333326] font-mono">←↑→↓</kbd>
              <span>Mover 1px (Shift = 10px)</span>
              <kbd className="bg-[#1a1a1a] px-1.5 py-0.5 rounded border border-[#33333326] font-mono">R</kbd>
              <span>Rotar 90° (Shift+R = -90°)</span>
              <kbd className="bg-[#1a1a1a] px-1.5 py-0.5 rounded border border-[#33333326] font-mono">[ ]</kbd>
              <span>Bajar / Subir capa</span>
              <kbd className="bg-[#1a1a1a] px-1.5 py-0.5 rounded border border-[#33333326] font-mono">Del</kbd>
              <span>Eliminar selección</span>
              <kbd className="bg-[#1a1a1a] px-1.5 py-0.5 rounded border border-[#33333326] font-mono">Esc</kbd>
              <span>Deseleccionar</span>
            </div>
          </div>
        </div>
      </div>

      {/* FINALIZATION LOADER */}
      {(finalizePhase === 'inpainting' || finalizePhase === 'compositing') && (
        <div className="absolute inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="bg-[#141414] border border-[#3333334d] rounded-2xl px-7 py-6 flex items-center gap-4 shadow-2xl">
            <Loader2 className="w-6 h-6 animate-spin text-[#CEABFF]" />
            <div className="flex flex-col">
              <span className="text-white font-bold text-[14px]">
                {finalizePhase === 'inpainting' ? 'Rellenando huecos con Bria Eraser…' : 'Componiendo versión final…'}
              </span>
              <span className="text-[#8a8a8a] text-[11px] mt-0.5">
                {finalizePhase === 'inpainting'
                  ? 'Generando el fondo limpio donde estaban los elementos movidos'
                  : 'Pegando las capas en sus nuevas posiciones'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* FINALIZATION ERROR TOAST */}
      {finalizeError && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-[71] bg-[#1a0e0e] border border-red-500/40 rounded-xl px-5 py-4 flex items-start gap-3 max-w-md shadow-2xl">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1 flex flex-col gap-1">
            <span className="text-white font-bold text-[13px]">No se pudo generar la versión final</span>
            <span className="text-[#a0a0a0] text-[12px]">{finalizeError}</span>
          </div>
          <button onClick={() => setFinalizeError(null)} className="text-[#8a8a8a] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* PREVIEW OVERLAY: before/after with accept/discard */}
      {finalizePhase === 'preview' && previewDataUrl && (
        <div className="absolute inset-0 z-[70] bg-[#000000] flex flex-col">
          <div className="flex items-center justify-between py-6 px-12 border-b border-[#33333326] shrink-0">
            <div className="flex flex-col gap-1">
              <h2 className="text-[24px] font-bold font-manrope text-white">Versión Final Generada</h2>
              <p className="text-[#8a8a8a] font-inter text-sm">
                Comparativa con el original. Si te convence, queda guardada como nueva variante del resultado.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={handleDiscardFinal}
                className="px-4 py-2 rounded-full bg-[#141414] border border-[#33333326] text-[#8a8a8a] hover:text-white hover:bg-[#1f1f1f] transition-colors cursor-pointer"
              >
                <span className="text-[12px] font-bold uppercase tracking-wider">Descartar</span>
              </button>
              <button
                onClick={handleAcceptFinal}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#ceabff] to-[#a371f7] text-black font-bold hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span className="text-[12px] font-bold uppercase tracking-wider">Guardar como nueva versión</span>
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-stretch p-8 gap-6 overflow-hidden">
            <div className="flex-1 flex flex-col gap-3 items-center min-h-0">
              <span className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider">Original</span>
              <div className="flex-1 w-full bg-[#0a0a0a] border border-[#33333326] rounded-xl flex items-center justify-center overflow-hidden">
                <img src={segmentation.sourceImageDataUrl} className="max-w-full max-h-full object-contain" />
              </div>
            </div>
            <div className="flex-1 flex flex-col gap-3 items-center min-h-0">
              <span className="text-[#CEABFF] text-[10px] font-bold uppercase tracking-wider">Reestructurada</span>
              <div className="flex-1 w-full bg-[#0a0a0a] border border-[#CEABFF66] rounded-xl flex items-center justify-center overflow-hidden">
                <img src={previewDataUrl} className="max-w-full max-h-full object-contain" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LayersEditor;
