import React, { useState, useRef, useEffect } from 'react';
import { Image as ImageIcon, Download, Loader2, AlertCircle, Layers, X, ChevronRight, ChevronLeft, ChevronDown, Maximize2, Eye, EyeOff, Home, Check, Pen, Eraser, Trash, ArrowRight } from 'lucide-react';
import { CANVAS_RESIZE_FORMATS, getFormatById } from './constants/canvasResizeFormats';
import {
  generateCanvasResizeGemini,
  regenerateCanvasWithNanoBananaPipeline,
  inpaintCanvasWithGemini,
  analyzeQAWithGemini
} from './services/geminiService';
import { generateCanvasResizeFal } from './services/falImageService';
import {
  getGeminiGenerationTimeoutMs,
  runWithTimeout,
  shouldUseFalAsPrimaryProvider,
} from './services/falImageService';
import { segmentFromUserBoxes } from './services/segmentationService';
import type { SegmentationResult, UserBoundingBox } from './types/layers';
import LayersEditor from './components/LayersEditor';
import BoundingBoxAnnotator from './components/BoundingBoxAnnotator';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { getProviderUnavailableMessage, getRuntimeConfig } from './config/runtimeConfig';
import { chooseGenerationPlan } from './features/ad-resize/domain/generationPlan';
import {
  createOutputMetadata,
  evaluateDeterministicQuality,
  type OutputMetadata,
} from './features/ad-resize/domain/outputQuality';
import {
  fileToBase64Payload,
  generateComposerJobViaBackend,
  generateCreativeViaBackend,
  type GenerateCreativeResponse,
} from './features/ad-resize/services/generationApiClient';

const runtimeConfig = getRuntimeConfig();
const GOOGLE_API_KEY = runtimeConfig.googleApiKey;

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message?: unknown }).message || 'Error desconocido');
  }
  return 'Error desconocido';
};

const getImageSize = (imageDataUrl: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('No se pudo leer el tamaño del output generado.'));
    image.src = imageDataUrl;
  });

interface GenerationResult {
  id: string;
  originalName: string;
  sourcePreviewUrl: string;
  historyBase64: string[];
  activeVersionIndex: number;
  formatId: string;
  isGenerating?: boolean;
  qaStatus?: 'pending' | 'passed' | 'failed';
  qaFeedback?: string;
  metadata?: OutputMetadata;
  error?: string;
}

interface Annotation {
  id: string;
  text: string;
  popupPos: { x: number, y: number };
  color: string;
  points: {x: number, y: number}[];
  brushSize: number;
}

function App() {
  const [sourceImages, setSourceImages] = useState<File[]>([]);
  const [sourcePreviews, setSourcePreviews] = useState<Record<string, string>>({});
  const [hoveredThumbnail, setHoveredThumbnail] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{x: number, y: number} | null>(null);
  
  const [selectedFormatIds, setSelectedFormatIds] = useState<string[]>([CANVAS_RESIZE_FORMATS[0].id]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ top: false, bottom: false });
  
  // States spanning the entire batch engine
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [isQAEnabled, setIsQAEnabled] = useState(false);
  
  const [results, setResults] = useState<GenerationResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Auteur Digital UI specifically introduced states
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [compareResult, setCompareResult] = useState<GenerationResult | null>(null);
  const [safeZoneToggles, setSafeZoneToggles] = useState<Record<string, boolean>>({});

  // Canvas Drawing & Annotations Engine States
  const [isDrawingMode, setIsDrawingMode] = useState(false);
  const [activeTool, setActiveTool] = useState<'pen' | 'eraser'>('pen');
  const [brushSize, setBrushSize] = useState(4);
  const [currentStroke, setCurrentStroke] = useState<{x: number, y: number}[]>([]);
  const [annotations, setAnnotations] = useState<Record<string, Annotation[]>>({});
  const [draftAnnotation, setDraftAnnotation] = useState<Annotation | null>(null);
  const [draftText, setDraftText] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawing = useRef(false);

  // Clear drawing UI state when opening a new comparison modal
  useEffect(() => {
     setIsDrawingMode(false);
     setBrushSize(4);
     setActiveTool('pen');
  }, [compareResult?.id]);

  // Resize internal tracker to keep canvas size matched to image
  useEffect(() => {
     if (compareResult && isDrawingMode && canvasRef.current) {
         // Initialize canvas dimensions
         const parent = canvasRef.current.parentElement;
         if (parent) {
             canvasRef.current.width = parent.clientWidth;
             canvasRef.current.height = parent.clientHeight;
         }
     }
  }, [compareResult, isDrawingMode]);
  const [individualPrompts, setIndividualPrompts] = useState<Record<string, string>>({});
  const [fullscreenSource, setFullscreenSource] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>(CANVAS_RESIZE_FORMATS[0]?.platform || '');
  
  // Batch Operations & Modding
  const [selectedVariantIds, setSelectedVariantIds] = useState<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [customGroupNames, setCustomGroupNames] = useState<Record<string, string>>({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);

  // Layers Editor (post-result decomposition) — user-driven flow:
  // 1. Open annotator → user draws boxes
  // 2. On submit, run SAM/rect segmentation per box
  // 3. Open LayersEditor with the resulting layers
  const [annotatorTarget, setAnnotatorTarget] = useState<{ resultId: string; imageDataUrl: string } | null>(null);
  const [layersTarget, setLayersTarget] = useState<SegmentationResult | null>(null);
  const [layersTargetResultId, setLayersTargetResultId] = useState<string | null>(null);
  const [segmentingId, setSegmentingId] = useState<string | null>(null);
  const [segmentingError, setSegmentingError] = useState<string | null>(null);
  const [composerBoxes, setComposerBoxes] = useState<UserBoundingBox[]>([]);

  const handleLayersCommit = (newImageDataUrl: string) => {
    if (!layersTargetResultId) return;
    setResults((prev) =>
      prev.map((r) => {
        if (r.id !== layersTargetResultId) return r;
        const newHistory = [...r.historyBase64, newImageDataUrl];
        return {
          ...r,
          historyBase64: newHistory,
          activeVersionIndex: newHistory.length - 1,
        };
      }),
    );
    setLayersTargetResultId(null);
  };

  const handleOpenLayers = (res: GenerationResult) => {
    const dataUrl = res.historyBase64[res.activeVersionIndex];
    if (!dataUrl) return;
    setSegmentingError(null);
    setAnnotatorTarget({ resultId: res.id, imageDataUrl: dataUrl });
  };

  const handleAnnotatorSubmit = async (boxes: UserBoundingBox[]) => {
    if (!annotatorTarget || boxes.length === 0) return;
    const { resultId, imageDataUrl } = annotatorTarget;
    if (resultId === '__composer_source__') {
      setComposerBoxes(boxes);
      setAnnotatorTarget(null);
      setSegmentingError(null);
      return;
    }
    setAnnotatorTarget(null);
    setSegmentingId(resultId);
    setSegmentingError(null);
    try {
      const seg = await segmentFromUserBoxes(imageDataUrl, boxes);
      if (seg.layers.length === 0) {
        setSegmentingError('No se pudo generar ninguna capa. Revisá las cajas y reintentá.');
      } else {
        setLayersTarget(seg);
        setLayersTargetResultId(resultId);
      }
    } catch (e: unknown) {
      console.error('Segmentation failed:', e);
      setSegmentingError(getErrorMessage(e));
    } finally {
      setSegmentingId(null);
    }
  };

  const handleFilesAdded = (files: FileList | null) => {
    if (!files) return;
    const newFiles = Array.from(files);
    
    setSourceImages(prev => [...prev, ...newFiles]);
    
    const newPreviews = { ...sourcePreviews };
    newFiles.forEach(file => {
      newPreviews[file.name] = URL.createObjectURL(file);
    });
    setSourcePreviews(newPreviews);
    setError(null);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    handleFilesAdded(e.target.files);
    e.target.value = '';
  };

  const removeSourceImage = (name: string) => {
    setSourceImages(prev => prev.filter(f => f.name !== name));
    setSourcePreviews(prev => {
      const next = { ...prev };
      URL.revokeObjectURL(next[name]);
      delete next[name];
      return next;
    });
  };

  const toggleFormat = (id: string) => {
    setSelectedFormatIds(prev => 
      prev.includes(id) 
        ? prev.filter(fId => fId !== id)
        : [...prev, id]
    );
  };

  const toggleGroup = (name: string) => {
    setExpandedGroups(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleSafeZone = (id: string) => {
    setSafeZoneToggles(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handlePromptChange = (id: string, value: string) => {
    setIndividualPrompts(prev => ({ ...prev, [id]: value }));
  };

  const handleDownloadSingle = (res: GenerationResult) => {
    const base64Data = res.historyBase64[res.activeVersionIndex];
    if(!base64Data) return;
    const format = getFormatById(res.formatId);
    const safeName = res.originalName.replace(/\.[^/.]+$/, "");
    const fileName = `${safeName}_${format?.label.replace(/[:\s]/g, '_')}_v${res.activeVersionIndex + 1}.png`;
    saveAs(base64Data, fileName);
  };

  const handleGenerateBatch = async () => {
    if (!GOOGLE_API_KEY && !runtimeConfig.generationApiBaseUrl) { setError(getProviderUnavailableMessage(runtimeConfig)); return; }
    if (sourceImages.length === 0) { setError('Please upload at least one source image.'); return; }
    if (selectedFormatIds.length === 0) { setError('Please select at least one format target.'); return; }
    if (runtimeConfig.generationApiBaseUrl && composerBoxes.length === 0) {
      const firstFile = sourceImages[0];
      const previewUrl = sourcePreviews[firstFile.name];
      if (previewUrl) {
        setAnnotatorTarget({ resultId: '__composer_source__', imageDataUrl: previewUrl });
        setError('Marcá producto y logo para usar Agentic Resize Composer MVP, luego volvé a generar.');
        return;
      }
    }

    const totalJobs = sourceImages.length * selectedFormatIds.length;
    setIsGenerating(true);
    setProgress({ current: 0, total: totalJobs });
    setError(null);
    setResults([]);

    let completed = 0;
    const initialPlaceholders: GenerationResult[] = [];
    const allJobs: { file: File; format: typeof CANVAS_RESIZE_FORMATS[0]; formatId: string; targetId: string }[] = [];
    
    sourceImages.forEach((file, fIdx) => {
      selectedFormatIds.forEach((formatId, idx) => {
        const format = getFormatById(formatId);
        if (format) {
          const targetId = `${file.name}-${formatId}-${Date.now()}-${fIdx}-${idx}`;
          initialPlaceholders.push({
            id: targetId,
            originalName: file.name,
            sourcePreviewUrl: sourcePreviews[file.name],
            formatId: format.id,
            historyBase64: [],
            activeVersionIndex: 0,
            isGenerating: true,
          });
          allJobs.push({ file, format, formatId, targetId });
        }
      });
    });

    // Mount placeholders instantly
    setResults(initialPlaceholders);

    if (runtimeConfig.generationApiBaseUrl && composerBoxes.length > 0) {
      try {
        const file = sourceImages[0];
        const payload = await fileToBase64Payload(file);
        const sourceSize = await getImageSize(sourcePreviews[file.name]);
        const formats = selectedFormatIds
          .map((formatId) => getFormatById(formatId))
          .filter((format): format is typeof CANVAS_RESIZE_FORMATS[0] => Boolean(format));
        const composerResult = await generateComposerJobViaBackend(runtimeConfig.generationApiBaseUrl, {
          sourceImageBase64: payload.base64,
          sourceMimeType: payload.mimeType,
          originalName: file.name,
          formats,
          assistedBoxes: composerBoxes,
          sourceSize,
        });

        setResults((current) =>
          current.map((item) => {
            const output = composerResult.outputs.find((candidate) => candidate.formatId === item.formatId);
            if (!output) {
              return { ...item, isGenerating: false, error: 'Composer no devolvió output para este formato.' };
            }
            return {
              ...item,
              historyBase64: [output.finalImage],
              activeVersionIndex: 0,
              isGenerating: false,
              qaStatus: output.status,
              qaFeedback: output.falRequestIds.length > 0
                ? `Composer traceability: ${output.falRequestIds.join(', ')}`
                : 'Composer completed without fal traceability.',
            };
          }),
        );
        setProgress({ current: totalJobs, total: totalJobs });
      } catch (composerError) {
        setError(getErrorMessage(composerError));
        setResults((current) => current.map((item) => ({ ...item, isGenerating: false, error: getErrorMessage(composerError) })));
      } finally {
        setIsGenerating(false);
      }
      return;
    }

    const CONCURRENCY_LIMIT = 3;
    let jobIndex = 0;

    const processNextJob = async () => {
      if (jobIndex >= allJobs.length) return;
      
      const currentIndex = jobIndex++;
      const { file, format, targetId } = allJobs[currentIndex];
      
      try {
        console.log(`Worker processing ${file.name} to ${format.label}...`);
        const generationPlan = chooseGenerationPlan(format);
        let result: GenerateCreativeResponse;

        if (runtimeConfig.generationApiBaseUrl) {
          const payload = await fileToBase64Payload(file);
          result = await generateCreativeViaBackend(runtimeConfig.generationApiBaseUrl, {
            sourceImageBase64: payload.base64,
            sourceMimeType: payload.mimeType,
            originalName: file.name,
            format,
            plan: generationPlan,
          });
        } else if (shouldUseFalAsPrimaryProvider(generationPlan.provider)) {
          result = await generateCanvasResizeFal(file, format, '');
        } else if (GOOGLE_API_KEY) {
          try {
            result = await runWithTimeout(
              generateCanvasResizeGemini(
                file,
                format,
                GOOGLE_API_KEY,
                '',
              ),
              getGeminiGenerationTimeoutMs(),
              `Gemini workflow for ${format.label}`,
            );
          } catch (geminiError) {
            console.warn(`Gemini failed for ${format.label}; trying fal.ai fallback.`, geminiError);
            result = await generateCanvasResizeFal(file, format, '');
          }
        } else {
          throw new Error(getProviderUnavailableMessage(runtimeConfig));
        }

        let qaStatus: 'passed' | 'failed' | undefined = undefined;
        let qaFeedback: string | undefined = undefined;

        if (isQAEnabled && GOOGLE_API_KEY) {
             const qaRes = await analyzeQAWithGemini(file, result.finalImage, GOOGLE_API_KEY);
             qaStatus = qaRes.status;
             qaFeedback = qaRes.feedback;
        }

        const actualSize = await getImageSize(result.finalImage);
        const qualityReport = evaluateDeterministicQuality({
          format,
          actualSize,
          aiQaStatus: qaStatus,
          retryCount: 0,
        });
        const metadata = result.metadata || createOutputMetadata({
          originalName: file.name,
          format,
          provider: generationPlan.provider,
          strategy: generationPlan.strategy,
          masterSize: generationPlan.masterSize,
          qualityReport,
        });

        setResults(current => current.map(item => 
          item.id === targetId ? { 
            ...item, 
            historyBase64: [result.finalImage], 
            activeVersionIndex: 0, 
            isGenerating: false,
            metadata,
            qaStatus,
            qaFeedback 
          } : item
        ));
      } catch (err: unknown) {
        console.error(`Error processing ${file.name} ${format.label}:`, err);
        const errorMessage = getErrorMessage(err);
        setResults(current => current.map(item => 
          item.id === targetId ? { ...item, isGenerating: false, error: errorMessage } : item
        ));
      } finally {
        completed++;
        setProgress({ current: completed, total: totalJobs });
        await processNextJob();
      }
    };

    try {
      // Iniciar los 6 workers paralelos
      const workers = [];
      for (let i = 0; i < Math.min(CONCURRENCY_LIMIT, allJobs.length); i++) {
        workers.push(processNextJob());
      }
      // Esperar a que terminen todos los hilos
      await Promise.all(workers);

    } catch (err: unknown) {
      setError(getErrorMessage(err));
    } finally {
      setIsGenerating(false);
    }
  };

  // Pipeline A: Autocorrection Autonomous (Nano Banana) - Ignora dibujos, compara capa pura vs destino
  const handleAutoCorrect = async (res: GenerationResult) => {
    if (!GOOGLE_API_KEY) { setError(getProviderUnavailableMessage(runtimeConfig)); return; }
    const format = getFormatById(res.formatId);
    if (!format) return;
    
    const file = sourceImages.find(f => f.name === res.originalName);
    if (!file) {
       setError("Original file not loaded in memory to regenerate.");
       return;
    }

    setResults(current => current.map(item => item.id === res.id ? { ...item, isGenerating: true } : item));
    setError(null);
    try {
      console.log(`Starting Auto-Correction Pipeline for ${res.originalName} -> ${format.label}`);
      
      const newResult = await regenerateCanvasWithNanoBananaPipeline(
          file, 
          res.historyBase64[res.activeVersionIndex], 
          format, 
          GOOGLE_API_KEY, 
          "" 
      );
      
      let qaStatus: 'passed' | 'failed' | undefined = res.qaStatus === 'pending' ? undefined : res.qaStatus;
      let qaFeedback = res.qaFeedback;
      if (isQAEnabled) {
          const qaRes = await analyzeQAWithGemini(file, newResult.finalImage, GOOGLE_API_KEY);
          qaStatus = qaRes.status;
          qaFeedback = qaRes.feedback;
      }
      const generationPlan = chooseGenerationPlan(format);
      const actualSize = await getImageSize(newResult.finalImage);
      const qualityReport = evaluateDeterministicQuality({
          format,
          actualSize,
          aiQaStatus: qaStatus,
          retryCount: (res.metadata?.retryCount || 0) + 1,
      });
      const metadata = createOutputMetadata({
          originalName: file.name,
          format,
          provider: generationPlan.provider,
          strategy: generationPlan.retryStrategies[0] || generationPlan.strategy,
          masterSize: generationPlan.masterSize,
          qualityReport,
      });

      setResults(prev => prev.map(item => {
         if(item.id === res.id) {
            const newHistory = [...item.historyBase64, newResult.finalImage];
            return {
               ...item,
               historyBase64: newHistory,
               activeVersionIndex: newHistory.length - 1,
               metadata,
               qaStatus: qaStatus,
               qaFeedback: qaFeedback
            };
         }
         return item;
      }));

      if (compareResult?.id === res.id) {
         setCompareResult(prev => prev ? { 
            ...prev, 
            historyBase64: [...prev.historyBase64, newResult.finalImage], 
            activeVersionIndex: prev.historyBase64.length,
            metadata,
            qaStatus: qaStatus,
            qaFeedback: qaFeedback
         } : null);
      }
    } catch (err: unknown) {
       setError(`Error en Auto-Corrección: ${getErrorMessage(err)}`);
    } finally {
       setResults(current => current.map(item => item.id === res.id ? { ...item, isGenerating: false } : item));
    }
  };

  // Pipeline B: Inpainting Manual (Gemini) - Usa Canvas Vectroes + Text Prompts
  const handleInpainting = async (res: GenerationResult) => {
    if (!GOOGLE_API_KEY) { setError(getProviderUnavailableMessage(runtimeConfig)); return; }
    const format = getFormatById(res.formatId);
    if (!format) return;
    
    const file = sourceImages.find(f => f.name === res.originalName);
    if (!file) {
       setError("Original file no recuperado en Inpainting.");
       return;
    }

    const customPrompt = individualPrompts[res.id] || "";
    const imageAnnotations = annotations[res.id] || [];
    let fullPrompt = customPrompt;
    
    if (imageAnnotations.length > 0) {
        const markersText = imageAnnotations.map(ann => `Marker ${ann.color}: "${ann.text}"`).join('. ');
        fullPrompt += `\n[INPAINTING MARKS DETECTED]: ${markersText}`;
    }

    if (!fullPrompt.trim() && imageAnnotations.length === 0) {
        setError("Por favor ingresa un texto de ajuste o dibuja sobre el lienzo.");
        return;
    }

    setResults(current => current.map(item => item.id === res.id ? { ...item, isGenerating: true } : item));
    setError(null);
    try {
      console.log(`Starting Inpainting Pipeline for ${res.id} con contexto:`, fullPrompt);
      
      let sourceImageToEdit = file;
      
      const base64Image = res.historyBase64[res.activeVersionIndex];
      let finalMergedBase64 = base64Image;

      if (imageAnnotations.length > 0) {
          finalMergedBase64 = await new Promise<string>((resolve, reject) => {
             const img = new Image();
             img.crossOrigin = "anonymous";
             img.onload = () => {
                 const canvas = document.createElement('canvas');
                 canvas.width = img.width;
                 canvas.height = img.height;
                 const ctx = canvas.getContext('2d')!;
                 ctx.drawImage(img, 0, 0);
                 
                 const domCanvasWidth = canvasRef.current ? canvasRef.current.width : img.width;
                 const domCanvasHeight = canvasRef.current ? canvasRef.current.height : img.height;
                 
                 const imgRatio = img.width / img.height;
                 const canvasRatio = domCanvasWidth / domCanvasHeight;

                 let renderWidth = domCanvasWidth;
                 let renderHeight = domCanvasHeight;
                 let offsetX = 0;
                 let offsetY = 0;

                 if (imgRatio > canvasRatio) {
                    renderHeight = domCanvasWidth / imgRatio;
                    offsetY = (domCanvasHeight - renderHeight) / 2;
                 } else {
                    renderWidth = domCanvasHeight * imgRatio;
                    offsetX = (domCanvasWidth - renderWidth) / 2;
                 }

                 const scaleX = img.width / renderWidth;
                 const scaleY = img.height / renderHeight;

                 ctx.globalAlpha = 1;
                 imageAnnotations.forEach(ann => {
                    ctx.beginPath();
                    if (ann.points && ann.points.length > 0) {
                       ctx.moveTo((ann.points[0].x - offsetX) * scaleX, (ann.points[0].y - offsetY) * scaleY);
                       for(let i = 1; i < ann.points.length; i++) {
                          ctx.lineTo((ann.points[i].x - offsetX) * scaleX, (ann.points[i].y - offsetY) * scaleY);
                       }
                    }
                    ctx.lineWidth = (ann.brushSize || 4) * Math.max(scaleX, scaleY);
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.strokeStyle = ann.color || '#ff0000';
                    ctx.stroke();
                 });
                 resolve(canvas.toDataURL('image/png', 1.0));
             };
             img.onerror = () => reject("Error loading base64 to merge");
             img.src = base64Image;
          });
      }

      const resBlob = await (await fetch(finalMergedBase64)).blob();
      sourceImageToEdit = new File([resBlob], `inpaint_${file.name}`, { type: "image/png" });

      const newResult = await inpaintCanvasWithGemini(
          sourceImageToEdit, 
          format, 
          GOOGLE_API_KEY, 
          fullPrompt
      );
      
      let qaStatus: 'passed' | 'failed' | undefined = res.qaStatus === 'pending' ? undefined : res.qaStatus;
      let qaFeedback = res.qaFeedback;
      if (isQAEnabled) {
          const qaRes = await analyzeQAWithGemini(file, newResult.finalImage, GOOGLE_API_KEY);
          qaStatus = qaRes.status;
          qaFeedback = qaRes.feedback;
      }
      const generationPlan = chooseGenerationPlan(format);
      const actualSize = await getImageSize(newResult.finalImage);
      const qualityReport = evaluateDeterministicQuality({
          format,
          actualSize,
          aiQaStatus: qaStatus,
          retryCount: (res.metadata?.retryCount || 0) + 1,
      });
      const metadata = createOutputMetadata({
          originalName: file.name,
          format,
          provider: generationPlan.provider,
          strategy: generationPlan.retryStrategies[0] || generationPlan.strategy,
          masterSize: generationPlan.masterSize,
          qualityReport,
      });
      
      setResults(prev => prev.map(item => {
         if(item.id === res.id) {
            const newHistory = [...item.historyBase64, newResult.finalImage];
            return {
               ...item,
               historyBase64: newHistory,
               activeVersionIndex: newHistory.length - 1,
               metadata,
               qaStatus: qaStatus,
               qaFeedback: qaFeedback
            };
         }
         return item;
      }));

      // Flush local state to avert overlapping lines and texts
      setAnnotations(prev => ({ ...prev, [res.id]: [] }));
      setIndividualPrompts(prev => ({ ...prev, [res.id]: "" }));

      if (compareResult?.id === res.id) {
         setCompareResult(prev => prev ? { 
            ...prev, 
            historyBase64: [...prev.historyBase64, newResult.finalImage], 
            activeVersionIndex: prev.historyBase64.length,
            metadata,
            qaStatus: qaStatus,
            qaFeedback: qaFeedback
         } : null);
      }
    } catch (err: unknown) {
       setError(`Error en Inpainting Manual: ${getErrorMessage(err)}`);
    } finally {
       setResults(current => current.map(item => item.id === res.id ? { ...item, isGenerating: false } : item));
    }
  };

  const handleDownloadAll = async () => {
    if (results.length === 0) return;
    const zip = new JSZip();
    results.forEach((res) => {
      const base64Data = res.historyBase64[res.activeVersionIndex]?.replace(/^data:image\/png;base64,/, '');
      if(!base64Data) return;
      const format = getFormatById(res.formatId);
      const safeName = res.originalName.replace(/\.[^/.]+$/, "");
      const fileName = `${safeName}_${format?.label.replace(/[:\s]/g, '_')}_v${res.activeVersionIndex + 1}.png`;
      zip.file(fileName, base64Data, { base64: true });
      if (res.metadata) {
        zip.file(fileName.replace(/\.png$/, '.metadata.json'), JSON.stringify(res.metadata, null, 2));
      }
    });

    try {
      const content = await zip.generateAsync({ type: 'blob' });
      saveAs(content, `Auteur_Batch_${Date.now()}.zip`);
    } catch (err) {
      console.error("Error zipping files:", err);
      setError("Failed to generate zip file.");
    }
  };

  // Group Handlers
  const handleDeleteGroup = (groupName: string) => {
    if(!window.confirm(`¿Estás seguro de que quieres eliminar el grupo '${customGroupNames[groupName] || groupName}' y todas sus variantes?`)) return;
    setResults(prev => prev.filter(r => r.originalName !== groupName));
    setSelectedVariantIds(prev => {
       const newSet = new Set(prev);
       results.filter(r => r.originalName === groupName).forEach(r => newSet.delete(r.id));
       return newSet;
    });
  };

  const handleDownloadGroup = async (groupName: string) => {
    const groupItems = results.filter(r => r.originalName === groupName);
    if (groupItems.length === 0) return;
    const zip = new JSZip();
    groupItems.forEach((res) => {
      const base64Data = res.historyBase64[res.activeVersionIndex]?.replace(/^data:image\/png;base64,/, '');
      if(!base64Data) return;
      const format = getFormatById(res.formatId);
      const safeName = (customGroupNames[groupName] || res.originalName).replace(/\.[^/.]+$/, "");
      const fileName = `${safeName}_${format?.label.replace(/[:\s]/g, '_')}.png`;
      zip.file(fileName, base64Data, { base64: true });
      if (res.metadata) {
        zip.file(fileName.replace(/\.png$/, '.metadata.json'), JSON.stringify(res.metadata, null, 2));
      }
    });
    const content = await zip.generateAsync({ type: 'blob' });
    saveAs(content, `${customGroupNames[groupName] || groupName}.zip`);
  };

  // Selection Handlers
  const handleCardInteraction = (id: string, e: React.MouseEvent | React.PointerEvent, isCheckboxClick: boolean = false) => {
     e.stopPropagation();
     const isCtrl = e.ctrlKey || e.metaKey;
     const isShift = e.shiftKey;
     
     setSelectedVariantIds(prev => {
        const next = new Set(prev);
        if (isShift && lastSelectedId) {
           const allIds = results.map(r => r.id);
           const start = allIds.indexOf(lastSelectedId);
           const end = allIds.indexOf(id);
           if (start !== -1 && end !== -1) {
              const [min, max] = [Math.min(start, end), Math.max(start, end)];
              const isChecking = !next.has(id);
              for (let i = min; i <= max; i++) {
                 if (isChecking) {
                    next.add(allIds[i]);
                 } else {
                    next.delete(allIds[i]);
                 }
              }
           }
        } else if (isCtrl || isCheckboxClick) {
           if (next.has(id)) next.delete(id);
           else next.add(id);
        } else {
           next.clear();
           next.add(id);
        }
        return next;
     });
     setLastSelectedId(id);
  };

  const handleBatchOperation = async (operation: 'zip' | 'regenerate' | 'delete') => {
     if (selectedVariantIds.size === 0) return;
     const targets = results.filter(r => selectedVariantIds.has(r.id));
     
     if (operation === 'delete') {
        if(!window.confirm(`¿Estás seguro de que quieres eliminar las ${targets.length} variantes seleccionadas?`)) return;
        setResults(prev => prev.filter(r => !selectedVariantIds.has(r.id)));
        setSelectedVariantIds(new Set());
     }
     
     if (operation === 'zip') {
        const zip = new JSZip();
        targets.forEach((res) => {
           const base64Data = res.historyBase64[res.activeVersionIndex]?.replace(/^data:image\/png;base64,/, '');
           if(!base64Data) return;
           const format = getFormatById(res.formatId);
           const safeName = (customGroupNames[res.originalName] || res.originalName).replace(/\.[^/.]+$/, "");
           const fileName = `${safeName}_${format?.label.replace(/[:\s]/g, '_')}_v${res.activeVersionIndex + 1}.png`;
           zip.file(fileName, base64Data, { base64: true });
           if (res.metadata) {
              zip.file(fileName.replace(/\.png$/, '.metadata.json'), JSON.stringify(res.metadata, null, 2));
           }
        });
        const content = await zip.generateAsync({ type: 'blob' });
        saveAs(content, `Seleccion_Auteur.zip`);
        setSelectedVariantIds(new Set());
     }
     
     if (operation === 'regenerate') {
        targets.forEach(res => {
           if(res.historyBase64.length < 4 && !res.isGenerating) {
              handleAutoCorrect(res);
           }
        });
        setSelectedVariantIds(new Set());
     }
  };

  const groupedResults = results.reduce((acc, current) => {
    if (!acc[current.originalName]) acc[current.originalName] = [];
    acc[current.originalName].push(current);
    return acc;
  }, {} as Record<string, GenerationResult[]>);

  // Derive aspect ratio logic for UI geometry previews
  const getAspectRatioClasses = (apiRatio: string) => {
     switch(apiRatio) {
        case '1:1': return 'aspect-square h-8';
        case '4:5': return 'aspect-[4/5] h-8';
        case '9:16': return 'aspect-[9/16] h-8';
        case '16:9': return 'aspect-[16/9] h-5';
        case '21:9': return 'aspect-[21/9] h-4';
        case '4:1': return 'aspect-[4/1] h-3';
        case '8:1': return 'aspect-[8/1] h-2';
        case '1:4': return 'aspect-[1/4] h-8';
        case '1:8': return 'aspect-[1/8] h-8';
        default: return 'aspect-square h-6';
     }
  };

  const handleScrollMask = () => {
     const el = scrollContainerRef.current;
     if (!el) return;
     setScrollState({
        top: el.scrollTop > 10,
        bottom: el.scrollHeight - el.clientHeight - el.scrollTop > 10
     });
  };

  useEffect(() => {
     handleScrollMask();
  }, [results, expandedGroups]);

  // --- DRAWING ENGINE HANDLERS (VECTOR INPAINTING) ---
  const DRAW_COLORS = ['#ff0000', '#00ffcc', '#00bfff', '#ff00ff', '#ffcc00'];
  
  const getActiveAnnotations = () => {
      if (!compareResult) return [];
      return annotations[compareResult.id] || [];
  };

  const redrawCanvas = () => {
      if (!canvasRef.current || !compareResult) return;
      const ctx = canvasRef.current.getContext('2d');
      if (!ctx) return;
      
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      const activeAnnotations = getActiveAnnotations();
      
      activeAnnotations.forEach(ann => {
          ctx.beginPath();
          if (ann.points && ann.points.length > 0) {
             ctx.moveTo(ann.points[0].x, ann.points[0].y);
             for(let i=1; i<ann.points.length; i++) {
                ctx.lineTo(ann.points[i].x, ann.points[i].y);
             }
          }
          ctx.lineWidth = ann.brushSize || 4;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = ann.color || '#ff0000';
          ctx.stroke();
      });
  };

  // Auto clear & redraw canvas when switching images or committing annotations
  useEffect(() => {
     redrawCanvas();
  }, [annotations, compareResult?.id, isDrawingMode]);

  const startDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingMode || !compareResult) return;
      isDrawing.current = true;
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setCurrentStroke([{ x, y }]);
      
      const ctx = canvasRef.current!.getContext('2d');
      if (ctx) {
         ctx.beginPath();
         ctx.moveTo(x, y);
      }
  };

  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawing.current || !isDrawingMode || !compareResult) return;
      e.preventDefault();
      
      const rect = canvasRef.current!.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      setCurrentStroke(prev => [...prev, { x, y }]);
      
      const ctx = canvasRef.current!.getContext('2d');
      if (ctx) {
         const activeCount = getActiveAnnotations().length;
         const strokeColor = DRAW_COLORS[activeCount % DRAW_COLORS.length];
         
         ctx.globalCompositeOperation = activeTool === 'eraser' ? 'destination-out' : 'source-over';
         ctx.lineWidth = brushSize;
         ctx.lineCap = 'round';
         ctx.lineJoin = 'round';
         ctx.strokeStyle = strokeColor;
         ctx.lineTo(x, y);
         ctx.stroke();
      }
  };

  const stopDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawing.current || !isDrawingMode || !compareResult) return;
      isDrawing.current = false;
      const ctx = canvasRef.current!.getContext('2d');
      if (ctx) ctx.closePath();
      
      if (activeTool === 'pen' && currentStroke.length > 5) {
         const activeCount = getActiveAnnotations().length;
         setDraftAnnotation({
            id: Date.now().toString(),
            text: "",
            popupPos: { x: e.clientX, y: e.clientY }, // absolute coordinate
            color: DRAW_COLORS[activeCount % DRAW_COLORS.length],
            points: [...currentStroke],
            brushSize: brushSize
         });
      }
      setCurrentStroke([]);
  };

  const clearCanvas = () => {
      if (canvasRef.current && compareResult) {
         const ctx = canvasRef.current.getContext('2d');
         ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
         setAnnotations(prev => ({ ...prev, [compareResult.id]: [] }));
      }
      setDraftAnnotation(null);
  };
  
  const deleteAnnotation = (imageId: string, annId: string) => {
      setAnnotations(prev => ({
          ...prev,
          [imageId]: (prev[imageId] || []).filter(a => a.id !== annId)
      }));
      // Redraw is handled gracefully by useEffect dependency on annotations
  };
  // -------------------------------

  return (
    <>
    <div className="min-h-screen lg:h-screen lg:max-h-screen lg:overflow-hidden p-4 lg:p-6 w-full flex flex-col gap-6">
      
      {/* Top Bar Navigation */}
      <header className="glass-panel px-5 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <button className="w-8 h-8 flex items-center justify-center rounded-md border border-[#3333334d] bg-[#141414] hover:bg-[#1f1f1f] text-white transition-colors cursor-pointer shadow-sm">
             <Home className="w-4 h-4" />
          </button>
          <div className="w-[1px] h-5 bg-[#3333334d]"></div>
          <h1 className="text-lg font-bold font-manrope tracking-tight text-white mt-0.5">
            Resize
          </h1>
        </div>
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-8 flex-1 min-h-0">
        
        {/* Left Column - Input & Settings */}
        <div className="flex flex-col gap-6 lg:h-full lg:min-h-0">
          
          <div className="glass-panel p-4 lg:p-6 flex flex-col gap-6 shrink-0">
            <h2 className="text-xl font-bold font-manrope text-white flex items-center justify-between">
               <span>Cargar Asset</span>
               {sourceImages.length > 0 && (
                  <div className="flex items-center gap-2">
                     <span className="text-xs font-inter text-[#8a8a8a] bg-[#141414] border border-[#3333334d] px-2 py-1 rounded-md">
                        {sourceImages.length} cargados
                     </span>
                     <button onClick={() => { setSourceImages([]); setSourcePreviews({}); }} className="text-[#8a8a8a] hover:text-[#CEABFF] bg-[#141414] border border-[#3333334d] p-1 rounded-md transition-colors cursor-pointer" title="Limpiar Todo">
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-brush-cleaning-icon lucide-brush-cleaning"><path d="m16 22-1-4"/><path d="M19 14a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v1a1 1 0 0 0 1 1"/><path d="M19 14H5l-1.973 6.767A1 1 0 0 0 4 22h16a1 1 0 0 0 .973-1.233z"/><path d="m8 22 1-4"/></svg>
                     </button>
                  </div>
               )}
            </h2>
            
            <label className="flex flex-col items-center justify-center w-full min-h-[120px] pb-2 border border-dashed border-[#3333334d] bg-[#101010] rounded-xl cursor-pointer hover:bg-[#141414] transition-all">
               <div className="flex flex-col items-center justify-center py-6 text-[#8a8a8a]">
                  <ImageIcon className="w-8 h-8 mb-2 opacity-50" />
                  <p className="text-sm font-semibold text-white">Upload Creatives</p>
               </div>
              <input type="file" multiple className="hidden" accept="image/*" onChange={handleImageUpload} />
            </label>

            {sourceImages.length > 0 && (
               <div className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
                  {sourceImages.map(file => (
                     <div 
                        key={file.name} 
                        onClick={() => setFullscreenSource(sourcePreviews[file.name])}
                        className="relative w-16 h-16 rounded-lg border border-[#3333334d] overflow-hidden flex-shrink-0 group cursor-pointer"
                     >
                        <img src={sourcePreviews[file.name]} alt={file.name} className="w-full h-full object-cover transition-transform group-hover:scale-110" />
                        <button 
                           onClick={(e) => { e.stopPropagation(); removeSourceImage(file.name); }}
                           className="absolute top-1 right-1 bg-black/80 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500/80"
                        >
                           <X className="w-3 h-3 text-white" />
                        </button>
                     </div>
                  ))}
               </div>
            )}
          </div>

          <div className="glass-panel p-4 lg:p-6 flex flex-col gap-6 lg:flex-1 lg:min-h-0">
            <div className="flex items-center justify-between shrink-0">
               <h2 className="text-xl font-bold font-manrope text-white">
                  Tamaños
               </h2>
               <div className="bg-[#141414] border border-[#33333326] px-2 py-1 rounded text-xs text-[#8a8a8a]">
                  {selectedFormatIds.length} seleccionado{selectedFormatIds.length !== 1 ? 's' : ''}
               </div>
            </div>
                   <div className="flex flex-col gap-6 lg:overflow-y-auto custom-scrollbar lg:flex-1 pr-6 pb-2">
               {[...new Set(CANVAS_RESIZE_FORMATS.map((format) => format.platform))].map(platform => {
                  const platformFormats = CANVAS_RESIZE_FORMATS.filter(f => f.platform === platform);
                  
                  const selectedInThisGroup = platformFormats.filter(f => selectedFormatIds.includes(f.id)).length;
                  const isExpanded = activeCategory === platform;
                  
                  return (
                     <div key={platform} id={`category-${platform.replace(/\s+/g, '-')}`} className="flex flex-col gap-3">
                        {/* Accordion Header */}
                        <div 
                           className="flex items-center gap-2 cursor-pointer group"
                           onClick={() => {
                              setActiveCategory(isExpanded ? '' : platform);
                              if (!isExpanded) {
                                  setTimeout(() => {
                                      const el = document.getElementById(`category-${platform.replace(/\s+/g, '-')}`);
                                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  }, 100);
                              }
                           }}
                        >
                           {isExpanded ? <ChevronDown className="w-5 h-5 text-[#CEABFF]" /> : <ChevronRight className="w-5 h-5 text-[#8a8a8a]" />}
                           <span className="text-[14px] font-bold text-[#8a8a8a] uppercase tracking-wider group-hover:text-white transition-colors">
                              {platform}
                           </span>
                           {selectedInThisGroup > 0 && (
                              <span className="ml-2 text-[10px] bg-[#CEABFF] text-black px-1.5 py-0.5 rounded-full font-bold">
                                 {selectedInThisGroup}
                              </span>
                           )}
                        </div>
                        
                        {/* Grid Toggles List */}
                        {isExpanded && (
                           <div className="grid grid-cols-[repeat(auto-fit,minmax(64px,1fr))] gap-3 pb-3">
                             {platformFormats.map((format: typeof CANVAS_RESIZE_FORMATS[0]) => {
                                const isSelected = selectedFormatIds.includes(format.id);
                                return (
                                 <button
                                    key={format.id}
                                   onClick={() => toggleFormat(format.id)}
                                   className={`flex flex-col items-center justify-between h-[84px] w-full rounded-lg border overflow-hidden transition-all p-0 ${
                                     isSelected
                                       ? 'bg-[#141414] border-[#CEABFF]'
                                       : 'bg-[#101010] border-[#33333326] hover:border-[#33333380]'
                                   }`}
                                 >
                                   <div className="flex-1 w-full flex items-center justify-center">
                                       <div className={`rounded-sm border shrink-0 transition-colors ${isSelected ? 'bg-[#CEABFF4D] border-[#CEABFF] shadow-[0_0_12px_rgba(206,171,255,0.25)]' : 'bg-[#3333334d] border-[#333333]'} ${getAspectRatioClasses(format.apiAspectRatio)}`}></div>
                                   </div>
                                   <div className={`w-full py-1 text-[9px] font-bold text-center uppercase tracking-wider transition-colors border-t ${isSelected ? 'bg-[#CEABFF] text-black border-[#CEABFF]' : 'bg-[#141414] border-[#33333326] text-[#8a8a8a]'}`}>
                                       {format.label.replace(`${platform} `, '')}
                                   </div>
                                 </button>
                               )
                             })}
                           </div>
                        )}
                     </div>
                  );
               })}
            </div>

            <div className="h-[1px] w-full bg-[#33333326] my-0 shrink-0"></div>
            
            <label className="flex items-center gap-2 cursor-pointer group shrink-0 select-none px-1">
               <div className={`w-4 h-4 rounded-sm border flex items-center justify-center transition-colors ${isQAEnabled ? 'bg-[#CEABFF] border-[#CEABFF]' : 'bg-[#141414] border-[#33333380] group-hover:border-[#8a8a8a]'}`}>
                  {isQAEnabled && <Check className="w-3 h-3 text-black" />}
               </div>
               <input 
                  type="checkbox" 
                  checked={isQAEnabled} 
                  onChange={(e) => setIsQAEnabled(e.target.checked)} 
                  className="hidden" 
               />
                <span className={`text-[12px] font-bold tracking-wide transition-colors ${isQAEnabled ? 'text-[#ceabff]' : 'text-[#8a8a8a] group-hover:text-white'}`}>
                   QA
                </span>
            </label>

            <button 
              onClick={handleGenerateBatch}
              disabled={sourceImages.length === 0 || selectedFormatIds.length === 0 || isGenerating}
              className="btn-primary w-full shadow-lg h-12 shrink-0"
            >
              {isGenerating ? (
                <><Loader2 className="w-5 h-5 animate-spin" /> Procesando {progress.current}/{progress.total}</>
              ) : (
                `Generar Adaptaciones (${sourceImages.length * selectedFormatIds.length})`
              )}
            </button>
          </div>
        </div>

        {/* Right Column - Results Grouped */}
        <div className="flex flex-col gap-4 lg:h-full relative lg:overflow-hidden">
          
          <div className="flex justify-between items-center shrink-0 pr-2 lg:pr-4">
            <h2 className="text-xl font-bold font-manrope flex items-center gap-2">
                Adaptaciones
            </h2>
            {results.length > 0 && (
              <button onClick={handleDownloadAll} className="flex items-center gap-2 text-sm text-[#8a8a8a] bg-[#141414] border border-[#33333326] px-4 py-2 rounded-lg hover:text-white transition-colors">
                <Download className="w-4 h-4" /> Descargar Todo
              </button>
            )}
          </div>

          <div 
             ref={scrollContainerRef}
             onScroll={handleScrollMask}
             className="flex flex-col gap-6 lg:overflow-y-auto custom-scrollbar pr-2 lg:pr-4 pb-12 lg:pb-24 lg:flex-1 transition-all duration-300"
             style={{
                maskImage: `linear-gradient(to bottom, ${scrollState.top ? 'transparent 0%' : 'black 0%'}, black 32px, black calc(100% - 32px), ${scrollState.bottom ? 'transparent 100%' : 'black 100%'})`,
                WebkitMaskImage: `linear-gradient(to bottom, ${scrollState.top ? 'transparent 0%' : 'black 0%'}, black 32px, black calc(100% - 32px), ${scrollState.bottom ? 'transparent 100%' : 'black 100%'})`
             }}
          >
            {error && (
              <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-lg text-red-200 flex items-start gap-3 shrink-0">
                <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
                <p className="text-sm">{error}</p>
              </div>
            )}

            {results.length === 0 && !isGenerating && !error ? (
              <div className="h-[400px] flex flex-col items-center justify-center text-[#8a8a8a] border border-dashed border-[#3333334d] rounded-xl flex-1 shrink-0">
                <Layers className="w-16 h-16 mb-4 opacity-20" />
                <p className="opacity-60 text-sm">Elementos redimensionados</p>
              </div>
            ) : (
              <div className="flex flex-col gap-6">
              {Object.entries(groupedResults).map(([originalName, items]) => {
                const isExpanded = expandedGroups[originalName];
                const thumb = sourcePreviews[originalName];
                
                return (
                   <div key={originalName} className="bg-[#0a0a0a] border border-[#33333326] rounded-xl flex flex-col relative transition-all duration-200 hover:z-50">
                      {/* Group Header */}
                      <div 
                         className={`flex items-center justify-between p-4 bg-[#0a0a0a] transition-all duration-200 border-b ${isExpanded ? 'border-[#33333326] rounded-t-xl' : 'border-transparent rounded-xl'}`}
                      >
                         <div className="flex items-center gap-4 cursor-pointer flex-1" onClick={() => toggleGroup(originalName)}>
                            {isExpanded ? <ChevronDown className="w-5 h-5 text-[#CEABFF] shrink-0" /> : <ChevronRight className="w-5 h-5 text-[#8a8a8a] shrink-0" />}
                            
                            {/* Hoverable Thumbnail */}
                            <div 
                               className="w-10 h-10 rounded-md bg-[#141414] border border-[#33333326] flex-shrink-0 relative group z-10 transition-transform hover:scale-105"
                               onMouseEnter={(e) => {
                                  if (thumb) {
                                     const rect = e.currentTarget.getBoundingClientRect();
                                     setHoverPos({ x: Math.max(20, rect.left - 290), y: rect.top - 120 });
                                     setHoveredThumbnail(thumb);
                                  }
                               }}
                               onMouseLeave={() => {
                                  setHoveredThumbnail(null);
                                  setHoverPos(null);
                               }}
                            >
                               {thumb ? <img src={thumb} className="w-full h-full object-cover rounded-md" /> : null}
                            </div>
                                                    <div className="flex flex-col text-left min-w-0 flex-1 pr-2" onClick={e => e.stopPropagation()}>
                               {editingGroupId === originalName ? (
                                  <input 
                                     autoFocus
                                     onBlur={() => setEditingGroupId(null)}
                                     onKeyDown={e => e.key === 'Enter' && setEditingGroupId(null)}
                                     value={customGroupNames[originalName] || originalName}
                                     onChange={e => setCustomGroupNames(p => ({...p, [originalName]: e.target.value}))}
                                     className="bg-[#141414] text-[15px] font-semibold text-white px-2 py-0.5 rounded border border-[#CEABFF] outline-none w-full" 
                                  />
                               ) : (
                                  <div className="flex items-center gap-2 group/edit cursor-text min-w-0 max-w-full" onClick={(e) => { e.stopPropagation(); setEditingGroupId(originalName); }} title="Click para renombrar">
                                     <span className="font-semibold text-[15px] text-white font-inter select-none group-hover/edit:text-[#CEABFF] transition-colors truncate">
                                        {customGroupNames[originalName] || originalName}
                                     </span>
                                     <button className="flex-shrink-0 text-[#8a8a8a] group-hover/edit:text-[#ceabff] transition-all p-1.5 bg-[#141414] border border-[#3333334d] group-hover/edit:border-[#ceabff4d] rounded-md opacity-0 group-hover/edit:opacity-100 flex items-center justify-center ml-1">
                                        <Pen className="w-3.5 h-3.5" />
                                     </button>
                                  </div>
                               )}
                               <span className="text-[13px] text-[#8a8a8a] flex items-center gap-2">
                                  Generadas {items.length} variantes
                                  {items.some(i => i.isGenerating) && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#CEABFF]" />}
                               </span>
                               {/* QA Global Error Tag */}
                               {isQAEnabled && items.some(i => i.qaStatus === 'failed') && (
                                  <div className="flex items-center gap-1.5 mt-1 border border-[#ef44444d] bg-[#ef44441a] px-2 py-0.5 rounded-full w-fit">
                                     <AlertCircle className="w-3 h-3 text-[#ef4444]" />
                                     <span className="text-[10px] font-bold tracking-wide text-[#ef4444]">{items.filter(i => i.qaStatus === 'failed').length} Inconsistencias de Marca</span>
                                  </div>
                               )}
                            </div>
                         </div>
                         <div className="flex items-center gap-2 shrink-0">
                            <button onClick={(e) => { e.stopPropagation(); handleDownloadGroup(originalName); }} className="text-xs text-[#8a8a8a] bg-[#141414] border border-[#3333334d] px-3 py-1.5 rounded-md hover:text-white hover:bg-[#1f1f1f] transition-colors flex gap-2 items-center cursor-pointer shadow-sm"><Download className="w-3.5 h-3.5" /> Descargar Grupo</button>
                            <button onClick={(e) => { e.stopPropagation(); handleDeleteGroup(originalName); }} className="p-1.5 text-red-500/70 bg-[#141414] border border-red-500/20 rounded-md hover:text-red-500 hover:bg-red-500/10 transition-colors flex items-center justify-center cursor-pointer shadow-sm" title="Borrar Contenedor">
                               <Trash className="w-4 h-4" />
                            </button>
                         </div>
                      </div>

                      {/* Group Content */}
                      {isExpanded && (
                         <div className="p-6 flex flex-wrap gap-8">
                            {items.map((res) => {
                               const format = getFormatById(res.formatId);
                               const safeZoneActive = safeZoneToggles[res.id] || false;
                               const prompt = individualPrompts[res.id] || '';
                               const hasInpaintingInput = !!prompt.trim() || (annotations[res.id] && annotations[res.id].length > 0);

                               return (
                                  <div key={res.id} className="flex flex-col gap-3 shrink-0" style={{ width: 220 }}>
                                     <div className="text-[13px] font-bold text-white font-inter flex justify-between items-center h-6 min-w-0">
                                        <span className="truncate pr-2">{format?.label}</span>
                                        {res.historyBase64.length > 1 && (
                                           <div className="flex gap-1 items-center bg-[#141414] border border-[#33333326] px-1 py-0.5 rounded-full text-[10px] text-[#8a8a8a]">
                                              {res.historyBase64.map((_, vIdx) => (
                                                 <button 
                                                   key={vIdx} 
                                                   onClick={() => setResults(current => current.map(item => item.id === res.id ? { ...item, activeVersionIndex: vIdx } : item))}
                                                   className={`w-4 h-4 rounded-full flex items-center justify-center transition-colors cursor-pointer ${res.activeVersionIndex === vIdx ? 'bg-[#CEABFF] text-black font-bold' : 'hover:bg-[#3333334d]'}`}
                                                 >
                                                    {vIdx + 1}
                                                 </button>
                                              ))}
                                           </div>
                                        )}
                                     </div>

                                     {/* Viewer Box */}
                                     <div 
                                        className={`relative w-full bg-[#141414] border rounded-lg flex items-center justify-center shrink-0 group transition-all cursor-pointer hover:z-50 ${selectedVariantIds.has(res.id) ? 'border-[#CEABFF] shadow-[0_0_0_2px_#CEABFF33]' : 'border-[#33333326] hover:border-[#8a8a8a]'}`}
                                        style={{ aspectRatio: format?.apiAspectRatio?.replace(':', '/') || '1' }}
                                        onClick={(e) => handleCardInteraction(res.id, e, false)}
                                     >
                                        {/* Normalized Native Custom Icon Checkbox */}
                                        <div 
                                           onClick={(e) => handleCardInteraction(res.id, e, true)}
                                           className={`absolute top-2 left-2 z-30 transition-all flex items-center justify-center w-5 h-5 rounded border ${selectedVariantIds.has(res.id) ? 'bg-[#CEABFF] border-[#CEABFF] opacity-100' : 'bg-[#00000080] border-white/30 opacity-0 group-hover:opacity-100 backdrop-blur hover:border-white/60'}`}
                                        >
                                          {selectedVariantIds.has(res.id) && <Check className="w-3.5 h-3.5 text-black stroke-[3px]" />}
                                        </div>

                                        {/* QA Floating Shield */}
                                        {res.qaStatus && (
                                           <div className={`absolute bottom-2 left-2 z-30 hover:z-[60] transition-all flex items-center justify-center w-7 h-7 rounded-sm shadow-xl border ${res.qaStatus === 'passed' ? 'bg-[#101010] border-[#10b981]' : res.qaStatus === 'failed' ? 'bg-[#101010] border-[#ef4444]' : 'bg-[#101010] border-[#f59e0b]'}`}>
                                              {res.qaStatus === 'passed' && <Check className="w-4 h-4 text-[#10b981]" />}
                                              {res.qaStatus === 'failed' && (
                                                 <div className="group/fail relative flex items-center justify-center w-full h-full">
                                                     <AlertCircle className="w-4 h-4 text-[#ef4444]" />
                                                     <div className="absolute left-[36px] bottom-0 w-[240px] bg-[#101010] backdrop-blur-md text-white text-[11px] p-4 rounded-xl border border-[#ef444466] opacity-0 pointer-events-none group-hover/fail:opacity-100 group-hover/fail:pointer-events-auto transition-all translate-y-2 group-hover/fail:translate-y-0 shadow-[0_10px_40px_rgba(239,68,68,0.2)] z-[100]">
                                                          <div className="flex items-center gap-2 mb-3">
                                                             <AlertCircle className="w-3.5 h-3.5 text-[#ef4444]" />
                                                             <span className="font-bold text-[#ef4444] uppercase tracking-[0.05em] text-[10px]">Auditoría de Diseño:</span>
                                                          </div>
                                                          <div className="text-[#dcdcdc] leading-[1.6] whitespace-pre-line font-medium italic">
                                                             {res.qaFeedback}
                                                          </div>
                                                      </div>
                                                 </div>
                                              )}
                                              {res.qaStatus === 'pending' && <Loader2 className="w-4 h-4 animate-spin text-[#f59e0b]" />}
                                           </div>
                                        )}

                                        {res.isGenerating ? (
                                           <div className="absolute inset-0 flex items-center justify-center bg-[#141414]/80 backdrop-blur-sm z-40">
                                              <Loader2 className="w-6 h-6 animate-spin text-[#8a8a8a]" />
                                           </div>
                                        ) : res.error ? (
                                           <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-950/20 backdrop-blur-sm z-40 p-4 text-center">
                                              <AlertCircle className="w-8 h-8 text-red-500 mb-2" />
                                              <span className="text-red-400 text-[11px] font-bold uppercase tracking-wider mb-1">Error de Generación</span>
                                              <span className="text-white/60 text-[10px] leading-tight line-clamp-3">{res.error}</span>
                                              <button 
                                                 onClick={(e) => { e.stopPropagation(); setResults(prev => prev.map(item => item.id === res.id ? { ...item, error: undefined } : item)); }}
                                                 className="mt-3 px-3 py-1 bg-red-500/20 hover:bg-red-500/40 border border-red-500/50 rounded text-red-200 text-[10px] uppercase font-bold transition-colors cursor-pointer"
                                              >
                                                 Cerrar Aviso
                                              </button>
                                           </div>
                                        ) : (
                                           <div className="absolute inset-0 pointer-events-none rounded-lg flex items-center justify-center p-2">
                                              <img src={res.historyBase64[res.activeVersionIndex]} alt={res.id} className="w-full h-full object-contain" />
                                           </div>
                                        )}

                                        {/* Physical Safezone Image Rendering */}
                                        {safeZoneActive && format?.visualSafezoneUrl && !res.isGenerating && (
                                           <div className="absolute inset-0 pointer-events-none z-10 flex items-center justify-center opacity-40 p-2">
                                              <img src={format.visualSafezoneUrl} className="w-full h-full object-contain" onError={(e) => (e.currentTarget.style.display = 'none')} />
                                           </div>
                                        )}

                                        {/* Delicate Hover Overlay Actions */}
                                        {!res.isGenerating && (
                                           <div className="absolute top-2 right-2 flex gap-1 bg-[#000000a6] backdrop-blur-md border border-[#3333334d] p-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity z-20 shadow-xl">
                                           <button onClick={(e) => { e.stopPropagation(); toggleSafeZone(res.id); }} className="p-1.5 hover:bg-white/10 rounded-md text-white/70 hover:text-white transition-colors cursor-pointer flex items-center gap-2 px-2" title="Ver Safe Zones">
                                              {safeZoneActive ? <EyeOff className="w-3.5 h-3.5 text-[#CEABFF]" /> : <Eye className="w-3.5 h-3.5" />}
                                              <span className="text-[10px] font-bold">{format?.aspectRatio}</span>
                                           </button>
                                           <button onClick={(e) => { e.stopPropagation(); setResults(current => current.filter(r => r.id !== res.id)); }} className="p-1.5 hover:bg-red-500/20 rounded-md text-white/70 hover:text-red-400 transition-colors cursor-pointer" title="Borrar Variante">
                                              <Trash className="w-3.5 h-3.5" />
                                           </button>
                                           <button onClick={(e) => { e.stopPropagation(); setCompareResult(res); }} className="p-1.5 hover:bg-white/10 rounded-md text-white/70 hover:text-white transition-colors cursor-pointer" title="Ampliar">
                                              <Maximize2 className="w-3.5 h-3.5" />
                                           </button>
                                           <button
                                              onClick={(e) => { e.stopPropagation(); handleOpenLayers(res); }}
                                              disabled={segmentingId === res.id}
                                              className="p-1.5 hover:bg-white/10 rounded-md text-white/70 hover:text-[#CEABFF] transition-colors cursor-pointer disabled:cursor-wait"
                                              title="Descomponer en capas editables"
                                           >
                                              {segmentingId === res.id
                                                 ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#CEABFF]" />
                                                 : <Layers className="w-3.5 h-3.5" />}
                                           </button>
                                           <button onClick={(e) => { e.stopPropagation(); handleDownloadSingle(res); }} className="p-1.5 hover:bg-white/10 rounded-md text-white/70 hover:text-white transition-colors cursor-pointer" title="Descargar">
                                              <Download className="w-3.5 h-3.5" />
                                           </button>
                                        </div>
                                        )}
                                      </div>

                                     {/* Feedback Bar */}
                                     {res.historyBase64.length >= 3 ? (
                                        <button className="w-full py-3 mt-1 bg-[#1a1a1a] text-[#8a8a8a] border border-[#33333326] rounded-md text-[12px] font-bold">
                                           Solicitar Diseñador
                                        </button>
                                     ) : res.isGenerating ? (
                                        <div className="flex flex-col items-center justify-center p-4 mt-1 border border-[#3333334d] rounded-lg bg-[#101010]">
                                           <div className="flex items-center gap-3">
                                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#CEABFF]" />
                                              <span className="text-[#8a8a8a] text-[11px] font-bold uppercase tracking-wider animate-pulse">Redimensionando...</span>
                                           </div>
                                        </div>
                                     ) : (
                                        <div className="flex flex-col">
                                            {/* Texto rapido */}
                                            <div className="flex flex-col gap-1.5 p-2 bg-[#101010] border border-[#33333326] rounded-t-lg border-b-0">
                                              <span className="text-[#8a8a8a] text-[10px] font-bold uppercase tracking-wider px-1">Ajuste por Texto</span>
                                              <div className="flex items-center justify-between w-full">
                                                 <input 
                                                    type="text" 
                                                    placeholder="Ej: Mover logo..."
                                                    value={prompt}
                                                    onChange={(e) => handlePromptChange(res.id, e.target.value)}
                                                    onKeyDown={(e) => { if (e.key === 'Enter' && !res.isGenerating) handleInpainting(res); }}
                                                    className="bg-transparent border-none outline-none text-[12px] text-white flex-1 px-1 min-w-0 placeholder:text-[#555]"
                                                 />
                                                 <button 
                                                    onClick={() => handleInpainting(res)}
                                                    className="w-6 h-6 flex shrink-0 items-center justify-center bg-[#141414] border border-[#3333334d] rounded cursor-pointer hover:bg-[#1f1f1f]"
                                                 >
                                                    <ArrowRight className="w-3 h-3 text-[#CEABFF]" />
                                                 </button>
                                              </div>
                                            </div>

                                            <button 
                                               onClick={() => handleAutoCorrect(res)}
                                               disabled={res.isGenerating || hasInpaintingInput}
                                               title={hasInpaintingInput ? "Desactivado porque hay instrucciones manuales presentes." : "Corrección Automática"}
                                               className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-[#ceabff] to-[#a371f7] text-black font-bold text-[12px] py-2.5 rounded-b-lg border-none hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:grayscale"
                                            >
                                               {res.isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Auto-Corrección'}
                                            </button>
                                        </div>
                                     )}

                                  </div>
                               )
                            })}
                         </div>
                      )}
                   </div>
                )
              })}
            </div>
          )}
          </div>
        </div>

      </div>
    </div>

    {/* FULLSCREEN COMPARE MODAL OVERLAY */}
    {compareResult && (() => {
       const format = getFormatById(compareResult.formatId);
       const promptCtx = individualPrompts[compareResult.id] || "";
       return (
       <div className="fixed inset-0 z-50 bg-[#000000] flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between py-8 px-12 border-b border-[#33333326] shrink-0">
             <div className="flex flex-col gap-1">
                <h2 className="text-[28px] font-bold font-manrope text-white">Modo Comparativa</h2>
                <p className="text-[#8a8a8a] font-inter text-sm">Adaptación a {format?.label}</p>
             </div>
             <div className="flex items-center gap-3">
                 <button 
                    onClick={() => toggleSafeZone(compareResult.id)} 
                    className={`flex items-center gap-2 px-4 py-2 rounded-full border transition-all cursor-pointer ${safeZoneToggles[compareResult.id] ? 'bg-[#CEABFF] text-black border-[#CEABFF]' : 'bg-[#141414] text-[#8a8a8a] border-[#33333326] hover:text-white'}`}
                 >
                    {safeZoneToggles[compareResult.id] ? <EyeOff className="w-4 h-4 text-black" /> : <Eye className="w-4 h-4" />}
                    <span className="text-[12px] font-bold uppercase tracking-wider">{safeZoneToggles[compareResult.id] ? 'Ocultar Safezone' : 'Ver Safezone'}</span>
                 </button>
                 <button onClick={() => setCompareResult(null)} className="w-10 h-10 rounded-full bg-[#141414] border border-[#33333326] flex items-center justify-center hover:bg-[#1f1f1f] transition-colors cursor-pointer">
                    <X className="w-5 h-5 text-white" />
                 </button>
              </div>
          </div>

          {/* Core Content Grid */}
          <div className="flex-1 w-full flex items-center justify-center p-8 lg:p-12 overflow-y-auto">
             <div className="w-full max-w-[1400px] grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-24 items-center">
             
               {/* Left Column (Original Asset + Feedback Box) */}
               <div className="flex flex-col gap-6 items-center w-full min-h-[500px] justify-center">
                  <h3 className="text-[#8a8a8a] font-inter text-sm font-medium tracking-wide">Asset Original</h3>
                  
                  {/* Source Viewer */}
                  <div className="w-full max-h-[40vh] aspect-square bg-[#141414] border border-[#33333326] rounded-xl flex items-center justify-center p-4">
                     <img src={compareResult.sourcePreviewUrl} className="w-full h-full object-contain" />
                  </div>

                  {/* Feedback & AutoFix Panel */}
                  <div className="w-full glass-floating p-4 flex flex-col gap-4">
                     <div className="flex justify-between items-center w-full">
                        <h4 className="text-white font-bold font-manrope text-[15px]">Feedback</h4>
                        <button 
                           onClick={() => setIsDrawingMode(!isDrawingMode)}
                           className={`flex items-center gap-2 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider rounded-md transition-colors ${isDrawingMode ? 'bg-[#CEABFF] text-black border border-[#CEABFF]' : 'bg-[#141414] text-[#8a8a8a] border border-[#3333334d] hover:text-white hover:bg-[#1f1f1f]'}`}
                           title="Modo Dibujo / Anotaciones"
                        >
                           <Pen className="w-3.5 h-3.5" />
                           Corrección visual
                        </button>
                     </div>
                     
                     {(() => {
                        const proxyItem = results.find(r => r.id === compareResult.id);
                        const isItemGenerating = proxyItem?.isGenerating || false;
                        const hasMaxVersions = compareResult.historyBase64.length >= 3;
                        const hasInpaintingInput = isDrawingMode || !!promptCtx.trim() || (annotations[compareResult.id] && annotations[compareResult.id].length > 0);
                        const hasDrawingButNoText = (annotations[compareResult.id] && annotations[compareResult.id].length > 0) && !promptCtx.trim();
                        
                        if (hasMaxVersions) {
                           return (
                              <button className="w-full py-4 mt-2 bg-[#1a1a1a] text-[#8a8a8a] border border-[#33333326] rounded-md text-[14px] font-bold">
                                 Solicitar Diseñador
                              </button>
                           );
                        }
                        
                        if (isItemGenerating) {
                           return (
                              <div className="flex flex-col flex-1 min-h-[160px] items-center justify-center p-8 mt-2 border border-[#3333334d] rounded-xl bg-[#101010] shadow-[0_0_24px_rgba(0,0,0,0.5)_inset]">
                                 <Loader2 className="w-10 h-10 animate-spin text-[#ceabff] mb-4" />
                                 <span className="text-[#ceabff] text-[13px] font-bold uppercase tracking-widest animate-pulse">Procesando Modificaciones...</span>
                                 <span className="text-[#666] text-[11px] font-inter mt-2 text-center">La IA está analizando tus anotaciones</span>
                              </div>
                           );
                        }

                        return (
                           <>
                              {/* Texto rapido */}
                              <div className="flex flex-col gap-2 p-3 bg-[#101010] border border-[#33333326] rounded-t-lg border-b-0">
                                <span className="text-[#8a8a8a] text-[11px] font-bold uppercase tracking-wider">Ajuste por Texto (o Corrección visual)</span>
                                <div className="flex items-center justify-between w-full">
                                   <input 
                                      type="text" 
                                      placeholder="P. ej: Mover el logo a la izquierda..."
                                      value={promptCtx}
                                      onChange={(e) => handlePromptChange(compareResult.id, e.target.value)}
                                      onKeyDown={(e) => { if (e.key === 'Enter' && !isItemGenerating) handleInpainting(compareResult); }}
                                      className="bg-transparent border-none outline-none text-[13px] text-white flex-1 placeholder:text-[#555] min-w-0"
                                   />
                                   <button 
                                      onClick={() => handleInpainting(compareResult)}
                                      className={`shrink-0 flex items-center justify-center gap-2 bg-[#141414] border border-[#3333334d] rounded cursor-pointer hover:bg-[#1f1f1f] transition-all overflow-hidden ${hasDrawingButNoText ? 'w-auto px-3 h-8' : 'w-8 h-8'}`}
                                      title={hasDrawingButNoText ? "Enviar regeneración respetando sólo los trazos indicados" : "Enviar cambios"}
                                   >
                                      {hasDrawingButNoText && <span className="text-[10px] font-bold text-[#ceabff] uppercase tracking-wider whitespace-nowrap">Enviar sin texto</span>}
                                      <ArrowRight className="w-4 h-4 text-[#ceabff]" />
                                   </button>
                                </div>
                              </div>
                              
                              <button 
                                 onClick={() => handleAutoCorrect(compareResult)}
                                 disabled={isItemGenerating || hasInpaintingInput}
                                 title={hasInpaintingInput ? "Desactivado porque hay instrucciones manuales presentes." : "Corrección Automática"}
                                 className="btn-primary w-full py-3.5 bg-gradient-to-r from-[#ceabff] to-[#a371f7] border-none text-black font-bold tracking-wide rounded-b-lg rounded-t-none cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed disabled:grayscale"
                              >
                                 {isItemGenerating ? <Loader2 className="w-4 h-4 animate-spin text-black" /> : 'Auto-Corrección'}
                              </button>
                           </>
                        );
                     })()}
                  </div>
               </div>

               {/* Right Column (Generated / AI Result + Versions) */}
               <div className="flex flex-col gap-6 items-center w-full h-full justify-center">
                  <div className="flex relative items-center justify-center gap-2">
                     <div className="w-2 h-2 rounded-full bg-[#1CC9B9]"></div>
                     <h3 className="text-white font-inter text-sm font-medium tracking-wide">Resultado de IA</h3>
                  </div>
                  
                  {/* Generation Wrapper */}
                  <div className="relative w-full max-h-[60vh] h-full flex flex-col items-center justify-center bg-[#141414] border border-[#33333326] rounded-xl p-2 shadow-2xl overflow-hidden aspect-square select-none touch-none group">
                     
                     {/* Navigation Arrows */}
                     <button 
                        className={`absolute left-4 top-1/2 -translate-y-1/2 z-50 bg-[#101010] border border-[#3333334d] p-3 rounded-full shadow-[0_4px_24px_rgba(0,0,0,0.8)] transition-all ${compareResult.historyBase64.length > 1 && compareResult.activeVersionIndex > 0 ? 'hover:bg-[#1f1f1f] hover:border-[#CEABFF] text-white cursor-pointer opacity-100' : 'text-[#333] opacity-50 cursor-not-allowed pointer-events-none'}`}
                        onClick={() => {
                           if (compareResult!.activeVersionIndex > 0) {
                              const newIdx = compareResult!.activeVersionIndex - 1;
                              setCompareResult({ ...compareResult!, activeVersionIndex: newIdx });
                              setResults(r => r.map(item => item.id === compareResult!.id ? { ...item, activeVersionIndex: newIdx } : item));
                           }
                        }}
                     >
                        <ChevronLeft className="w-6 h-6" />
                     </button>

                     <button 
                        className={`absolute right-4 top-1/2 -translate-y-1/2 z-50 bg-[#101010] border border-[#3333334d] p-3 rounded-full shadow-[0_4px_24px_rgba(0,0,0,0.8)] transition-all ${compareResult.historyBase64.length > 1 && compareResult.activeVersionIndex < compareResult.historyBase64.length - 1 ? 'hover:bg-[#1f1f1f] hover:border-[#CEABFF] text-white cursor-pointer opacity-100' : 'text-[#333] opacity-50 cursor-not-allowed pointer-events-none'}`}
                        onClick={() => {
                           if (compareResult!.activeVersionIndex < compareResult!.historyBase64.length - 1) {
                              const newIdx = compareResult!.activeVersionIndex + 1;
                              setCompareResult({ ...compareResult!, activeVersionIndex: newIdx });
                              setResults(r => r.map(item => item.id === compareResult!.id ? { ...item, activeVersionIndex: newIdx } : item));
                           }
                        }}
                     >
                        <ChevronRight className="w-6 h-6" />
                     </button>

                     <img src={compareResult.historyBase64[compareResult.activeVersionIndex]} className="w-full h-full object-contain pointer-events-none" />
                     
                     {/* Fullscreen Safezone Overlay */}
                     {safeZoneToggles[compareResult.id] && format?.visualSafezoneUrl && (
                        <div className="absolute inset-0 pointer-events-none z-10 flex items-center justify-center opacity-40 p-2">
                           <img src={format.visualSafezoneUrl} className="w-full h-full object-contain" />
                        </div>
                     )}
                     
                     {/* QA Floating Shield IN MODAL */}
                     {compareResult.qaStatus && (
                        <div className={`absolute bottom-4 left-4 z-40 transition-all flex items-center justify-center w-10 h-10 rounded-lg shadow-2xl border-2 ${compareResult.qaStatus === 'passed' ? 'bg-[#101010] border-[#10b981]' : compareResult.qaStatus === 'failed' ? 'bg-[#101010] border-[#ef4444]' : 'bg-[#101010] border-[#f59e0b]'}`}>
                           {compareResult.qaStatus === 'passed' && <Check className="w-5 h-5 text-[#10b981]" />}
                           {compareResult.qaStatus === 'failed' && (
                              <div className="group/fail relative flex items-center justify-center w-full h-full cursor-help">
                                  <AlertCircle className="w-5 h-5 text-[#ef4444]" />
                                  <div className="absolute left-[56px] bottom-0 w-[240px] bg-[#101010] backdrop-blur-md text-white text-[12px] p-4 rounded-xl border border-[#ef444466] opacity-0 pointer-events-none group-hover/fail:opacity-100 group-hover/fail:pointer-events-auto transition-all translate-y-3 group-hover/fail:translate-y-0 shadow-[0_10px_40px_rgba(0,0,0,0.8)] z-50">
                                      <span className="font-bold text-[#ef4444] block mb-2 uppercase tracking-wide border-b border-[#ef44444d] pb-2">Inconsistencias Detectadas:</span>
                                      <span className="text-[#cccccc] leading-relaxed block mt-2">{compareResult.qaFeedback}</span>
                                  </div>
                              </div>
                           )}
                           {compareResult.qaStatus === 'pending' && <Loader2 className="w-5 h-5 animate-spin text-[#f59e0b]" />}
                        </div>
                     )}
                     
                     {/* DRAWING OVERLAY */}
                     {isDrawingMode && (
                        <canvas 
                           ref={canvasRef}
                           onPointerDown={startDrawing}
                           onPointerMove={draw}
                           onPointerUp={stopDrawing}
                           onPointerOut={stopDrawing}
                           className="absolute inset-0 cursor-crosshair z-10 touch-none w-full h-full opacity-60"
                        />
                     )}
                     
                     {/* Saved Annotations badges */}
                     {getActiveAnnotations().map((ann, i) => (
                         <div key={ann.id} style={{ left: ann.popupPos.x, top: ann.popupPos.y - 12, borderColor: ann.color }} className="fixed -translate-x-1/2 -translate-y-1/2 bg-[#101010] border text-white font-inter rounded-full flex items-center gap-2 pl-1 pr-3 py-1 shadow-2xl pointer-events-auto z-20 transition-transform hover:scale-105">
                            <div style={{ backgroundColor: ann.color }} className="w-5 h-5 rounded-full flex items-center justify-center text-black font-bold text-[10px] shrink-0">{i + 1}</div>
                            <span className="text-[12px] font-medium tracking-wide whitespace-nowrap">{ann.text}</span>
                            <button onClick={() => deleteAnnotation(compareResult.id, ann.id)} className="ml-1 opacity-50 hover:opacity-100 hover:text-red-400 cursor-pointer">
                               <X className="w-3.5 h-3.5" />
                           </button>
                         </div>
                     ))}
                     
                     {/* Drawing Toolbar Overlay */}
                     {isDrawingMode && (
                        <div className="absolute top-4 right-4 z-30 flex items-center gap-2 bg-[#000000a6] backdrop-blur-md border border-[#3333334d] p-1.5 rounded-xl shadow-2xl pointer-events-auto">
                           <button onClick={() => setActiveTool('pen')} className={`p-2 rounded-lg transition-colors cursor-pointer ${activeTool === 'pen' ? 'bg-[#CEABFF] text-black' : 'text-[#8a8a8a] hover:bg-white/10 hover:text-white'}`}><Pen className="w-4 h-4" /></button>
                           <button onClick={() => setActiveTool('eraser')} className={`p-2 rounded-lg transition-colors cursor-pointer ${activeTool === 'eraser' ? 'bg-[#CEABFF] text-black' : 'text-[#8a8a8a] hover:bg-white/10 hover:text-white'}`}><Eraser className="w-4 h-4" /></button>
                           <div className="w-px h-6 bg-[#333333]"></div>
                           <input type="range" min="2" max="25" value={brushSize} onChange={(e) => setBrushSize(parseInt(e.target.value))} className="w-20 accent-[#CEABFF] cursor-pointer" />
                           <div className="w-px h-6 bg-[#333333]"></div>
                           <button onClick={clearCanvas} className="p-2 rounded-lg transition-colors text-red-400 hover:bg-red-400/20 cursor-pointer"><Trash className="w-4 h-4" /></button>
                        </div>
                     )}

                     {/* Draft Annotation Form Bubble */}
                     {draftAnnotation && (
                        <div 
                           style={{ left: draftAnnotation.popupPos.x, top: draftAnnotation.popupPos.y, borderColor: draftAnnotation.color }} 
                           className="fixed z-[200] -translate-x-1/2 mt-2 p-3 bg-[#101010] border shadow-[0_10px_40px_rgba(0,0,0,0.8)] rounded-xl flex items-center gap-2 min-w-[260px] pointer-events-auto"
                        >
                           <div style={{ backgroundColor: draftAnnotation.color }} className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-black font-bold text-[11px]">
                              {getActiveAnnotations().length + 1}
                           </div>
                           <input 
                              autoFocus
                              type="text" 
                              placeholder="¿Qué ajustamos aquí?"
                              value={draftText}
                              onChange={e => setDraftText(e.target.value)}
                              onKeyDown={e => {
                                 if (e.key === 'Enter' && draftText.trim()) {
                                    setAnnotations(p => ({ ...p, [compareResult.id]: [...(p[compareResult.id] || []), { ...draftAnnotation, text: draftText }] }));
                                    setDraftAnnotation(null);
                                    setDraftText("");
                                 }
                              }}
                              className="bg-transparent border-none outline-none text-white text-[13px] flex-1 min-w-0"
                           />
                           <button 
                              onClick={() => {
                                 if (draftText.trim()) {
                                    setAnnotations(p => ({ ...p, [compareResult.id]: [...(p[compareResult.id] || []), { ...draftAnnotation, text: draftText }] }));
                                    setDraftAnnotation(null);
                                    setDraftText("");
                                 }
                              }}
                              className="w-7 h-7 shrink-0 bg-[#141414] border border-[#3333334d] hover:bg-[#1f1f1f] rounded-md flex items-center justify-center cursor-pointer transition-colors"
                           >
                              <ArrowRight className="w-3.5 h-3.5 text-white" />
                           </button>
                           <button onClick={() => { setDraftAnnotation(null); setDraftText(""); clearCanvas(); }} className="text-[#8a8a8a] hover:text-red-400 p-1 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                        </div>
                     )}
                  </div>

                  {/* Version Selector Carousel */}
                  {compareResult.historyBase64.length > 1 && (
                     <div className="flex items-center gap-3 bg-[#101010] border border-[#33333326] rounded-full px-4 py-2 mt-2">
                        <span className="text-[#8a8a8a] text-xs font-inter tracking-wide mr-2">Versiones</span>
                        {compareResult.historyBase64.map((_, vIdx) => (
                           <button 
                              key={vIdx} 
                              onClick={() => setCompareResult(prev => prev ? { ...prev, activeVersionIndex: vIdx } : null)}
                              className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer font-bold ${compareResult.activeVersionIndex === vIdx ? 'bg-[#CEABFF] text-black scale-110 shadow-[0_0_15px_#CEABFF66]' : 'text-[#8a8a8a] hover:bg-[#3333334d] hover:text-white'}`}
                           >
                              {vIdx + 1}
                           </button>
                        ))}
                     </div>
                  )}
               </div>
               
             </div>
          </div>
       </div>
       );
    })()}

    {/* FULLSCREEN SOURCE IMAGE MODAL */}
    {fullscreenSource && (
       <div className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-8 backdrop-blur-sm" onClick={() => setFullscreenSource(null)}>
          <img src={fullscreenSource} className="max-w-full max-h-full object-contain drop-shadow-2xl" onClick={(e) => e.stopPropagation()} />
          <button onClick={() => setFullscreenSource(null)} className="absolute top-6 right-6 w-10 h-10 rounded-full bg-[#141414] border border-[#33333326] flex items-center justify-center hover:bg-[#1f1f1f] transition-colors cursor-pointer">
             <X className="w-5 h-5 text-white" />
          </button>
       </div>
    )}

    {/* Floating Checked Items Actions Island */}
    {selectedVariantIds.size > 0 && (
       <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-4 bg-[#141414] border border-[#CEABFF66] shadow-[0_10px_40px_rgba(0,0,0,0.8)] px-5 py-3 rounded-2xl transform transition-transform">
          <span className="text-white font-manrope font-bold shrink-0 bg-[#2a2a2a] px-3 py-1 rounded-full text-[13px] flex items-center gap-3">
             {selectedVariantIds.size} seleccionados
             <button onClick={() => setSelectedVariantIds(new Set())} className="text-[#8a8a8a] py-0.5 hover:text-red-400 transition-colors cursor-pointer"><X className="w-3.5 h-3.5" /></button>
          </span>
          <div className="w-px h-6 bg-[#333333]"></div>
          <button onClick={() => handleBatchOperation('zip')} className="text-[13px] font-semibold text-white hover:text-[#CEABFF] transition-colors cursor-pointer px-1">Descargar ZIP</button>
          <button onClick={() => handleBatchOperation('regenerate')} className="text-[13px] font-semibold text-white hover:text-[#CEABFF] transition-colors cursor-pointer px-1">Auto corrección</button>
          <div className="w-px h-6 bg-[#333333]"></div>
          <button onClick={() => handleBatchOperation('delete')} className="text-[13px] font-semibold text-red-400 flex items-center gap-2 hover:text-red-300 transition-colors cursor-pointer"><Trash className="w-4 h-4" /> Eliminar</button>
       </div>
    )}

    {/* GLOBAL HOVER THUMBNAIL PREVIEW */}
    <div
       className={`fixed z-[99999] pointer-events-none transition-opacity duration-200 bg-[#0a0a0ae6] backdrop-blur-md border border-[#3333334d] shadow-[0_20px_60px_rgba(0,0,0,0.8)] rounded-2xl flex items-center justify-center p-2 w-[280px] h-[280px] ${hoveredThumbnail && hoverPos ? 'opacity-100' : 'opacity-0'}`}
       style={hoverPos ? { left: hoverPos.x, top: hoverPos.y } : { left: -1000, top: -1000 }}
    >
       {hoveredThumbnail && (
          <img
             src={hoveredThumbnail}
             className="max-w-full max-h-full object-contain rounded-lg shadow-black/80 shadow-2xl"
          />
       )}
    </div>

    {/* BOUNDING BOX ANNOTATOR — user marks elements before segmentation */}
    {annotatorTarget && (
       <BoundingBoxAnnotator
          imageDataUrl={annotatorTarget.imageDataUrl}
          onSubmit={handleAnnotatorSubmit}
          onCancel={() => setAnnotatorTarget(null)}
       />
    )}

    {/* LAYERS EDITOR — post-result decomposition */}
    {layersTarget && (() => {
       const targetResult = layersTargetResultId ? results.find((r) => r.id === layersTargetResultId) : undefined;
       const targetFormat = targetResult ? getFormatById(targetResult.formatId) : undefined;
       return (
          <LayersEditor
             segmentation={layersTarget}
             onClose={() => { setLayersTarget(null); setLayersTargetResultId(null); }}
             onCommit={handleLayersCommit}
             safezoneUrl={targetFormat?.visualSafezoneUrl}
             formatLabel={targetFormat?.label}
          />
       );
    })()}

    {/* SEGMENTATION GLOBAL LOADER */}
    {segmentingId && !layersTarget && (
       <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="bg-[#141414] border border-[#3333334d] rounded-2xl px-6 py-5 flex items-center gap-4 shadow-2xl">
             <Loader2 className="w-5 h-5 animate-spin text-[#CEABFF]" />
             <div className="flex flex-col">
                <span className="text-white font-bold text-[13px]">Generando capas...</span>
                <span className="text-[#8a8a8a] text-[11px]">Procesando recortes (SAM 3.1 para Silueta, directo para Rect)</span>
             </div>
          </div>
       </div>
    )}

    {/* SEGMENTATION ERROR TOAST */}
    {segmentingError && (
       <div className="fixed bottom-8 right-8 z-[100] bg-[#1a0e0e] border border-red-500/40 rounded-xl px-5 py-4 flex items-start gap-3 max-w-md shadow-2xl">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1 flex flex-col gap-1">
             <span className="text-white font-bold text-[13px]">Error al segmentar</span>
             <span className="text-[#a0a0a0] text-[12px]">{segmentingError}</span>
          </div>
          <button onClick={() => setSegmentingError(null)} className="text-[#8a8a8a] hover:text-white transition-colors">
             <X className="w-4 h-4" />
          </button>
       </div>
    )}

    </>
  );
}

export default App;
