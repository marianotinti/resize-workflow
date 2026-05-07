import { GoogleGenAI } from '@google/genai';
import { type CanvasResizeFormat, buildCanvasResizePrompt } from '../constants/canvasResizeFormats';
import { renderFinalOutputFromMaster } from '../features/ad-resize/domain/deterministicRenderer';
import { chooseGenerationPlan } from '../features/ad-resize/domain/generationPlan';
import { getGeminiGenerationTimeoutMs, runWithTimeout } from './falImageService';

type GeminiPart = { text: string } | { inlineData: { data: string; mimeType: string } };
type GeminiRequest = Parameters<GoogleGenAI['models']['generateContent']>[0];
interface GeminiErrorShape {
    status?: string;
    code?: number;
    error?: {
        status?: string;
        code?: number;
        message?: string;
    };
    message?: string;
}

const toGeminiError = (error: unknown): GeminiErrorShape => (
    typeof error === 'object' && error !== null ? error as GeminiErrorShape : {}
);

const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    const geminiError = toGeminiError(error);
    return geminiError.error?.message || geminiError.message || 'Unknown error';
};

const compressFileForAPI = async (file: File, maxDim = 1536): Promise<File> => {
    return new Promise((resolve) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
            URL.revokeObjectURL(url);
            const { width, height } = img;
            if (width <= maxDim && height <= maxDim) { resolve(file); return; }
            const scale = maxDim / Math.max(width, height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => {
                if (blob) resolve(new File([blob], file.name, { type: 'image/jpeg' }));
                else resolve(file);
            }, 'image/jpeg', 0.8);
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
        img.src = url;
    });
};

const normalizeImageDimensions = (base64: string, format: CanvasResizeFormat): Promise<string> => {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const targetW = format.width;
            const targetH = format.height;
            
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(`data:image/png;base64,${base64}`);
            
            // Maximize interpolation quality during resize
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            
            const sourceRatio = img.width / img.height;
            const targetRatio = targetW / targetH;
            let sourceX = 0;
            let sourceY = 0;
            let sourceW = img.width;
            let sourceH = img.height;

            if (sourceRatio > targetRatio) {
                sourceW = Math.round(img.height * targetRatio);
                sourceX = Math.round((img.width - sourceW) / 2);
            } else {
                sourceH = Math.round(img.width / targetRatio);
                sourceY = Math.round((img.height - sourceH) / 2);
            }

            ctx.drawImage(img, sourceX, sourceY, sourceW, sourceH, 0, 0, targetW, targetH);
            resolve(canvas.toDataURL('image/png')); // Output lossless PNG to preserve maximum fidelity
        };
        img.onerror = () => resolve(`data:image/png;base64,${base64}`);
        img.src = `data:image/png;base64,${base64}`;
    });
};

/**
 * Universal Retry Helper with Exponential Backoff
 * Handles 500 (Internal Server Error) and 429 (Rate Limit) from Google API
 */
async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3, initialDelay = 1000): Promise<T> {
    let lastError: unknown;
    for (let i = 0; i <= maxRetries; i++) {
        try {
            return await fn();
        } catch (error: unknown) {
            lastError = error;
            const geminiError = toGeminiError(error);
            const status = geminiError.status || geminiError.error?.status || "";
            const code = geminiError.code || geminiError.error?.code || 0;
            
            // Retry only on 500 (Internal) or 429 (Rate Limit)
            const isRetriable = code === 500 || code === 429 || status === "INTERNAL" || status === "RESOURCE_EXHAUSTED";
            
            if (!isRetriable || i === maxRetries) {
                throw error;
            }

            const delay = initialDelay * Math.pow(2, i);
            console.warn(`⚠️ Gemini API ${code} error. Retrying in ${delay}ms... (Attempt ${i + 1}/${maxRetries})`);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    throw lastError;
}

export const generateCanvasResizeGemini = async (
    sourceImage: File,
    format: CanvasResizeFormat,
    apiKey: string,
    userFeedback?: string,
): Promise<{ finalImage: string }> => {
    try {
        console.log(`🧠 Canvas Resize (Gemini Direct SDK): Generating ${format.label} (${format.aspectRatio})`);
        const generationPlan = chooseGenerationPlan(format);
        
        // Initialize SDK
        const ai = new GoogleGenAI({ apiKey });

        const compressed = await compressFileForAPI(sourceImage, 1536);
        const arrayBuffer = await compressed.arrayBuffer();
        const base64 = btoa(
            new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
        );
        const mimeType = compressed.type || 'image/jpeg';
        const enhancedPrompt = buildCanvasResizePrompt(format, [
            `Generation plan: provider=${generationPlan.provider}, strategy=${generationPlan.strategy}, master=${generationPlan.masterSize.width}x${generationPlan.masterSize.height}, final=${generationPlan.finalSize.width}x${generationPlan.finalSize.height}.`,
            userFeedback || '',
        ].filter(Boolean).join('\n'));
        const parts: GeminiPart[] = [
            { text: enhancedPrompt },
            { text: 'Source Image:' },
            { inlineData: { data: base64, mimeType } }
        ];

        const request = {
            model: 'gemini-3.1-flash-image-preview',
            contents: [{
                role: 'user',
                parts
            }],
            config: {
                responseModalities: ['IMAGE'],
                imageConfig: {
                    aspectRatio: generationPlan.providerAspectRatio,
                    imageSize: '2K',
                },
                thinkingConfig: {
                    thinkingLevel: 'HIGH',
                    includeThoughts: false,
                },
            },
        } as unknown as GeminiRequest;
        const response = await runWithTimeout(
            withRetry(() => ai.models.generateContent(request)),
            getGeminiGenerationTimeoutMs(),
            `Gemini generation for ${format.label}`,
        );

        // 5. Extract final image
        const candidate = response?.candidates?.[0];
        if (!candidate?.content?.parts) {
            throw new Error(`No image returned for ${format.label}`);
        }

        let finalBase64 = '';
        for (const part of candidate.content.parts) {
            if (part.inlineData && part.inlineData.mimeType?.startsWith('image/')) {
                finalBase64 = part.inlineData.data || ''; 
            }
        }

        if (!finalBase64) {
            throw new Error(`No final image in response for ${format.label}`);
        }

        const finalImage = await renderFinalOutputFromMaster(finalBase64, generationPlan)
            .catch(() => normalizeImageDimensions(finalBase64, format));
        return { finalImage };
    } catch (error: unknown) {
        console.error(`❌ Canvas Resize error for ${format.label}:`, error);
        throw new Error(`Error resizing to ${format.label}: ${getErrorMessage(error)}`);
    }
};

/**
 * PIPELINE MANUAL: Inpainting (Vector + Texto)
 * Localiza los errores apuntados y dibuja encima eliminando los trazos.
 */
export const inpaintCanvasWithGemini = async (
    sourceImage: File,
    format: CanvasResizeFormat,
    apiKey: string,
    userFeedback: string,
): Promise<{ finalImage: string }> => {
    try {
        console.log(`🖌️ Canvas Inpainting: Generando corrección visual`);
        
        const ai = new GoogleGenAI({ apiKey });
        const compressed = await compressFileForAPI(sourceImage, 1536);
        const arrayBuffer = await compressed.arrayBuffer();
        const base64 = btoa(new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        const mimeType = compressed.type || 'image/jpeg';
        
        const inpaintPrompt = `CRITICAL DIRECTIVE: You are an INPAINTING model mode.
Your objective is to apply the following textual feedback EXACTLY on the image.
Textual feedback: "${userFeedback}"
If you see neon colored scribbles, circles or lines (e.g., bright red, neon green), those are MANUAL ANNOTATIONS drawn by the user to highlight EXACTLY where the problem is.

Strict Rules:
1. ONLY modify the specific elements mentioned in the feedback or marked by neon colors.
2. CRITICAL: Your final output MUST NOT contain the neon markings. You must paint over them naturally, restoring the underlying design properly as if the annotations never existed.
3. EXTREMELY IMPORTANT: The ENTIRE REST of the image (pixels, textures, background, other logos, lighting) MUST BE PRESERVED as an exact 1:1 identical copy of the input.
4. If you redraw or alter anything not explicitly asked, it is a catastrophic failure. Make absolutely certain that everything else remains 100% physically identical to the source image.

Output the final ad creative in identical resolution.`;

        const request = {
            model: 'gemini-3.1-flash-image-preview',
            contents: [{
                role: 'user',
                parts: [
                    { text: inpaintPrompt },
                    { text: 'The ad creative with inpainting markers/feedback:' },
                    { inlineData: { data: base64, mimeType } },
                ],
            }],
            config: {
                responseModalities: ['IMAGE'],
                imageConfig: {
                    aspectRatio: format.apiAspectRatio,
                    imageSize: '2K',
                },
                thinkingConfig: {
                    thinkingLevel: 'HIGH',
                    includeThoughts: false,
                },
            },
        } as unknown as GeminiRequest;
        const response = await withRetry(() => ai.models.generateContent(request));

        const candidate = response?.candidates?.[0];
        if (!candidate?.content?.parts) throw new Error(`No image returned`);

        let finalBase64 = '';
        for (const part of candidate.content.parts) {
            if (part.inlineData && part.inlineData.mimeType?.startsWith('image/')) {
                finalBase64 = part.inlineData.data || ''; 
            }
        }

        if (!finalBase64) throw new Error(`No final image in response`);

        const finalImage = await normalizeImageDimensions(finalBase64, format);
        return { finalImage };
    } catch (error: unknown) {
        console.error(`❌ Inpainting error:`, error);
        throw new Error(`Error inpainting: ${getErrorMessage(error)}`);
    }
};

/**
 * PIPELINE 2-PASOS: "Nano Banana"
 * 1. Gemini 3.1 Pro Preview analiza la original + adaptada y detecta desviaciones.
 * 2. Se envía la información estructurada a Nano Banana Engine para corregir la capa.
 */
export const regenerateCanvasWithNanoBananaPipeline = async (
    sourceImage: File,
    currentBase64Result: string,
    format: CanvasResizeFormat,
    apiKey: string,
    userFeedback?: string,
): Promise<{ finalImage: string }> => {
    try {
        console.log(`🍌 Pipeline 2-Pasos Iniciado para: ${format.label} (${format.aspectRatio})`);
        
        // --- STEP 1: GEMINI PRO ANALYSIS ---
        console.log(`[Paso 1] Analizando desviaciones con Gemini 3.1 Pro...`);
        const ai = new GoogleGenAI({ apiKey });
        const compressed = await compressFileForAPI(sourceImage, 1536);
        const arrayBuffer = await compressed.arrayBuffer();
        const base64Src = btoa(new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        const mimeTypeSrc = compressed.type || 'image/jpeg';
        
        const cleanCurrent = currentBase64Result.replace(/^data:image\/\w+;base64,/, '');

        const analysisPrompt = `
Eres un Analista de Corrección Artística.
Tengo el 'Asset Original' (imagen 1) y un 'Resultado Adaptado' (imagen 2).
El Resultado Adaptado falló en respetar la jerarquía visual de la marca y/o cortó logos/caras/textos.
Por favor, analiza las desviaciones basándote en que el aspecto objetivo es ${format.aspectRatio}.
Feedback del usuario en particular para arreglar: "${userFeedback || 'Respeta la jerarquía visual'}."
Devuelve SOLO un prompt de texto muy detallado que servirá para alimentar un motor de IA que reconstruirá las capas dañadas.
`;
        const analysisResponse = await ai.models.generateContent({
            model: 'gemini-3.1-pro-preview',
            contents: [{
                role: 'user',
                parts: [
                    { text: analysisPrompt },
                    { text: 'Asset Original:' },
                    { inlineData: { data: base64Src, mimeType: mimeTypeSrc } },
                    { text: 'Resultado Adaptado (con fallos):' },
                    { inlineData: { data: cleanCurrent, mimeType: 'image/jpeg' } },
                ],
            }],
        });
        
        const correctionPrompt = analysisResponse.text || "Enhance and fix the layout according to brand guidelines.";
        console.log(`[Paso 1 Completado] Propuesta de corrección: "${correctionPrompt}"`);

        // --- STEP 2: NANO BANANA ENGINE REGENERATION (MOCK CALL) ---
        // Aquí deberías colocar el endpoint real de tu Worker de Nano Banana.
        console.log(`[Paso 2] Enviando a Nano Banana para reconstrucción...`);
        
        // Simulación: Como no tenemos las credenciales de Banana en este entorno demo, 
        // usaremos Gemini Flash pasándole el nuevo prompt súper-optimizados para recrearlo por ahora.
        const result = await generateCanvasResizeGemini(
             sourceImage, 
             format, 
             apiKey, 
             `[CORRECCIÓN AUTOMÁTICA DETECTADA: ${correctionPrompt}]`
        );
        
        console.log(`🍌 Pipeline Nano Banana Exitoso.`);
        return { finalImage: result.finalImage };

    } catch (error: unknown) {
        console.error(`❌ Nano Banana Pipeline error for ${format.label}:`, error);
        throw new Error(`Error en motor de corrección ${format.label}: ${getErrorMessage(error)}`);
    }
};

/**
 * PIPELINE SECUENCIAL DE QUALITY ASSURANCE
 * Analiza una imagen producida contra la original devolviendo un Status JSON riguroso.
 */
export const analyzeQAWithGemini = async (
    sourceImage: File,
    generatedBase64: string,
    apiKey: string
): Promise<{ status: 'passed' | 'failed', feedback?: string }> => {
    try {
        console.log(`🔍 PIPELINE QA: Analizando imagen generada contra el asset original...`);
        const ai = new GoogleGenAI({ apiKey });
        
        const compressed = await compressFileForAPI(sourceImage, 1536);
        const arrayBuffer = await compressed.arrayBuffer();
        const base64Src = btoa(new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
        const mimeTypeSrc = compressed.type || 'image/jpeg';
        
        const cleanGeneratedBase64 = generatedBase64.replace(/^data:image\/\w+;base64,/, '');
        const qaPrompt = `You are a Senior Advertising Design Quality Assurance Auditor.
Focus exclusively on the following 4 criteria to evaluate if the NEW ADAPTED layout (second image) is a production-ready version of the ORIGINAL (first image).

IMPORTANT: Use the ORIGINAL ASSET as the quality baseline. If the original contains low resolution, existing blurriness, or artifacts, do NOT mark the adaptation as "failed" for these same reasons. Only penalize NEW inconsistencies or distortions introduced by the AI.

CRITERIA:
1. Igualdad de elementos (Personajes y Producto): All subjects, characters, and products from the original must be present and correctly composed.
2. Logos: Branding must be present. Colors for logos MUST match the ORIGINAL hex values exactly without distortions.
3. Paleta de colores y Entorno: All main backgrounds, gradients, and ambient lighting must logically extend and match the original asset exactly.
4. Estilo Tipográfico: Typography MUST match the original visual style. Font colors, weights (boldness), and overall visual hierarchy must mimic the original.

DO NOT ANALYZE SPELLING OR LEGIBILITY. Ignore any blurry text, typos, or missing letters. You must ONLY evaluate the visual *style* and *color* of the text, never its reading content.
FAIL policy: Fail ONLY if there are NOTABLE new visual deviations or distortions in the 4 points above that weren't in the original. Be highly lenient; do not invent or exaggerate errors.
PASS policy: If the design feels intentionally adapted, extends the background properly, and preserves the product/logo integrity, mark as "passed" immediately.

Return your analysis strictly in JSON format matching exactly this interface:
{
  "status": "passed" | "failed",
  "feedback": "If failed, MUST BE IN SPANISH. Only output a list of short bullet points (max 10 words per point) detailing the exact criteria failed. Example: '- Logos: El logo principal está estirado.\\n- Texto: Error en el valor de la promoción.'). If passed, leave empty."
}
Ensure the output is valid JSON without any markdown formatting wrappers.`;

        const request = {
            model: 'gemini-3.1-pro-preview',
            contents: [{
                role: 'user',
                parts: [
                    { text: qaPrompt },
                    { text: 'ORIGINAL CREATIVE:' },
                    { inlineData: { data: base64Src, mimeType: mimeTypeSrc } },
                    { text: 'NEW ADAPTED LAYOUT TO QA:' },
                    { inlineData: { data: cleanGeneratedBase64, mimeType: 'image/jpeg' } },
                ],
            }],
            config: {
                responseMimeType: "application/json",
            },
        } as unknown as GeminiRequest;
        const response = await withRetry(() => ai.models.generateContent(request));
        
        let jsonRes: { status?: string; feedback?: string | string[] };
        try {
            const rawText = response.text?.replace(/```json/g, '').replace(/```/g, '').trim() || '{}';
            jsonRes = JSON.parse(rawText);
        } catch {
            console.error("❌ Fallo parseando QA JSON de Gemini", response.text);
            return { status: 'failed', feedback: 'Error leyendo el análisis de la IA.' };
        }

        console.log(`✅ Pipeline QA Terminado. Status: ${jsonRes.status}`);
        
        const isFailed = jsonRes.status === 'failed';
        let cleanFeedback = Array.isArray(jsonRes.feedback) ? jsonRes.feedback.join('\n') : (jsonRes.feedback || '');
        
        if (isFailed && cleanFeedback.trim() === '') {
            cleanFeedback = '- Anomalías y distorsiones visuales detectadas (Sin detallar).\n- Por favor valida textos o estiramientos manualmente.';
        }

        return { 
            status: isFailed ? 'failed' : 'passed', 
            feedback: cleanFeedback 
        };

    } catch (error: unknown) {
        console.error(`❌ Error en QA Secuencial:`, error);
        return { status: 'failed', feedback: 'Error ejecutando Supervisor QA: ' + getErrorMessage(error) };
    }
};
