/**
 * Canvas Resize Format Definitions
 * 
 * Safe zone coordinates extracted programmatically from mask images.
 * White areas = safe (content allowed), Black areas = danger (UI overlays, avoid placing important content).
 * Coordinates are expressed as percentages of the canvas dimensions.
 */

export interface SafeZone {
    /** Percentage from top edge where safe area begins */
    top: number;
    /** Percentage from top edge where safe area ends */
    bottom: number;
    /** Percentage from left edge where safe area begins */
    left: number;
    /** Percentage from left edge where safe area ends */
    right: number;
}

export interface DangerZone {
    name: string;
    top: number;
    bottom: number;
    left: number;
    right: number;
}

export interface CanvasResizeFormat {
    id: string;
    label: string;
    platform: 'Google' | 'TikTok' | 'Meta';
    aspectRatio: string;
    /** The API aspect ratio value for Gemini */
    apiAspectRatio: '1:1' | '4:5' | '9:16' | '16:9';
    /** Main safe area where important content should be placed */
    safeZone: SafeZone;
    /** Areas where platform UI overlays may obscure content */
    dangerZones: DangerZone[];
    /** Pre-built text description of safe zones for prompt injection */
    safeZonePromptText: string;
    /** Path to an external visual layout guide (JPG/PNG) used as an image overlay in UI */
    visualSafezoneUrl?: string;
}

// --- Coordinate data extracted from mask images ---

const buildSafeZonePrompt = (format: Omit<CanvasResizeFormat, 'safeZonePromptText'>): string => {
    const sz = format.safeZone;
    let text = `CONTENT PLACEMENT GUIDE for ${format.platform} ${format.aspectRatio} (these are invisible compositional constraints, NOT visual elements — do NOT draw or visualize them):\n`;
    text += `- SAFE AREA: All important content (logos, text, CTAs, product, headlines) must be placed within top=${sz.top}% to bottom=${sz.bottom}%, left=${sz.left}% to right=${sz.right}%.\n`;
    text += `- Areas where platform UI will cover content (avoid placing important elements here):\n`;
    for (const dz of format.dangerZones) {
        text += `  • ${dz.name}: top=${dz.top}%-${dz.bottom}%, left=${dz.left}%-${dz.right}%\n`;
    }
    text += `- Background imagery MUST extend edge-to-edge naturally. Only the PLACEMENT of text/logos/CTAs is restricted — the image itself should fill the entire canvas with no borders or visual markers.\n`;
    return text;
};

// --- Google Formats ---

const google1x1 = {
    id: 'google_1_1',
    label: 'Google 1:1',
    platform: 'Google' as const,
    aspectRatio: '1:1',
    apiAspectRatio: '1:1' as const,
    visualSafezoneUrl: '/safezones/Google1x1.jpg',
    safeZone: { top: 10, bottom: 64, left: 4, right: 91 },
    dangerZones: [
        { name: 'UI Overlays', top: 64, bottom: 100, left: 0, right: 100 },
        { name: 'Navigation', top: 0, bottom: 10, left: 0, right: 100 },
    ],
};

const google4x5 = {
    id: 'google_4_5',
    label: 'Google 4:5',
    platform: 'Google' as const,
    aspectRatio: '4:5',
    apiAspectRatio: '4:5' as const,
    visualSafezoneUrl: '/safezones/Google4x5.jpg',
    safeZone: { top: 8, bottom: 65, left: 4, right: 91 },
    dangerZones: [
        { name: 'Top UI', top: 0, bottom: 8, left: 0, right: 100 },
        { name: 'Bottom UI', top: 65, bottom: 100, left: 0, right: 100 },
        { name: 'Right Sidebar', top: 8, bottom: 65, left: 91, right: 100 },
    ],
};

const google9x16 = {
    id: 'google_9_16',
    label: 'Google 9:16',
    platform: 'Google' as const,
    aspectRatio: '9:16',
    apiAspectRatio: '9:16' as const,
    visualSafezoneUrl: '/safezones/Google9x16.jpg',
    safeZone: { top: 15, bottom: 65, left: 4, right: 83 },
    dangerZones: [
        { name: 'Top Navbar', top: 0, bottom: 15, left: 0, right: 100 },
        { name: 'UI Sidebar', top: 15, bottom: 65, left: 83, right: 100 },
        { name: 'Bottom Controls', top: 65, bottom: 100, left: 0, right: 100 },
    ],
};

const google16x9 = {
    id: 'google_16_9',
    label: 'Google 16:9',
    platform: 'Google' as const,
    aspectRatio: '16:9',
    apiAspectRatio: '16:9' as const,
    visualSafezoneUrl: '/safezones/Google16x9.jpg',
    safeZone: { top: 17, bottom: 64, left: 2, right: 92 },
    dangerZones: [
        { name: 'Top UI', top: 0, bottom: 17, left: 0, right: 100 },
        { name: 'Bottom UI', top: 64, bottom: 100, left: 0, right: 100 },
        { name: 'Right UI', top: 17, bottom: 64, left: 92, right: 100 },
    ],
};

// --- Meta Formats ---

const meta9x16 = {
    id: 'meta_9_16',
    label: 'Meta 9:16',
    platform: 'Meta' as const,
    aspectRatio: '9:16',
    apiAspectRatio: '9:16' as const,
    visualSafezoneUrl: '/safezones/Meta9x16.jpg',
    safeZone: { top: 15, bottom: 80, left: 7, right: 93 },
    dangerZones: [
        { name: 'Top UI', top: 0, bottom: 15, left: 0, right: 100 },
        { name: 'Bottom UI', top: 80, bottom: 100, left: 0, right: 100 },
        { name: 'Right UI', top: 15, bottom: 80, left: 93, right: 100 },
    ],
};

// --- TikTok Formats ---

const tiktok9x16 = {
    id: 'tiktok_9_16',
    label: 'TikTok 9:16',
    platform: 'TikTok' as const,
    aspectRatio: '9:16',
    apiAspectRatio: '9:16' as const,
    visualSafezoneUrl: '/safezones/TikTok9x16.jpg',
    safeZone: { top: 10, bottom: 74, left: 5, right: 78 },
    dangerZones: [
        { name: 'Right Sidebar', top: 25, bottom: 75, left: 78, right: 95 },
        { name: 'Bottom Controls', top: 74, bottom: 100, left: 0, right: 100 },
    ],
};

export const CANVAS_RESIZE_FORMATS: CanvasResizeFormat[] = [
    google1x1,
    google4x5,
    google9x16,
    google16x9,
    meta9x16,
    tiktok9x16,
].map(base => ({
    ...base,
    safeZonePromptText: buildSafeZonePrompt(base),
}));

/**
 * Get a format by its ID
 */
export const getFormatById = (id: string): CanvasResizeFormat | undefined => {
    return CANVAS_RESIZE_FORMATS.find(f => f.id === id);
}

/**
 * Build the full generation prompt for canvas resize.
 * Uses the SPACE framework: Subject -> Preservation -> Action -> Context -> Enhancement
 */
export const buildCanvasResizePrompt = (format: CanvasResizeFormat, userFeedback?: string): string => {
    const orientation = format.aspectRatio === '16:9' ? 'horizontal' : format.aspectRatio === '1:1' ? 'square' : format.aspectRatio === '4:5' ? 'portrait' : 'vertical';

    let prompt = `You are a professional advertising designer performing an ad creative resize task. Your objective is to take an existing ad image and recompose it into a different aspect ratio for cross-platform deployment, preserving 100% of the brand identity and visual elements.

SUBJECT: This is an existing advertising creative that needs to be adapted to a new canvas format for media buying across ad platforms.

ACTION: Recreate this ad as a new ${format.aspectRatio} ${orientation} composition. Redistribute and recompose all visual elements to fit the new canvas proportionally and naturally. Extend the background to fill the new canvas dimensions.

PRESERVATION — CRITICAL:
- Reproduce every visual element EXACTLY as it appears in the original: logo, brand name, colors, typography, text content, product imagery, CTA buttons, legal text, app store icons.
- Match the exact color palette, gradients, shadows, and visual effects.
- Do NOT invent, add, or remove ANY element.

TYPOGRAPHY — HIGH PRIORITY:
- All text must be character-by-character identical to the original. Reproduce each word exactly as spelled.
- Preserve font style, weight, size proportions, color, and positioning relative to other elements.
- Headlines, subheadlines, CTAs, legal disclaimers, and any other text must be legible and sharp.
- If the original has text in a specific language, keep it in that exact language with the exact same wording.

CONTEXT:
- This is an ad creative resize workflow for cross-platform media deployment.
- Target format: ${format.aspectRatio} (${orientation}) for ${format.platform} ads.
- The goal is to produce a production-ready ad variant that looks intentionally designed for this format, not cropped or stretched.
- ${format.safeZonePromptText}

ENHANCEMENT:
- The image must extend edge-to-edge with no border, frame, outline, or white margin.
- Professional advertising quality with sharp details and clean edges.
- Production-ready output suitable for paid media deployment.
- No watermarks, no artifacts, no distorted elements.`;

    if (userFeedback) {
        prompt += `\n\nADDITIONAL INSTRUCTIONS FROM USER:\n${userFeedback}`;
    }

    return prompt;
};
