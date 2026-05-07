export interface SafeZone {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DangerZone {
  name: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type AdPlatform = 'Meta' | 'DV360' | 'Web/App' | 'Google' | 'TikTok';
export type AdFormatFamily =
  | 'square'
  | 'moderateHorizontal'
  | 'vertical'
  | 'skyscraper'
  | 'extremeHorizontal'
  | 'ultraWide';
export type OutputFormat = 'png' | 'jpg' | 'webp';
export type ApiAspectRatio =
  | '1:1'
  | '4:5'
  | '9:16'
  | '16:9'
  | '3:2'
  | '4:3'
  | '3:4'
  | '1:4'
  | '4:1'
  | '1:8'
  | '8:1'
  | '21:9';
export type GenerationStrategy =
  | 'smartCrop'
  | 'scaledMaster'
  | 'layeredRecompose'
  | 'middleStrip'
  | 'bannerRescue';

export interface CanvasResizeFormat {
  id: string;
  label: string;
  platform: AdPlatform;
  width: number;
  height: number;
  aspectRatio: string;
  family: AdFormatFamily;
  apiAspectRatio: ApiAspectRatio;
  minLogoArea: number;
  minProductArea: number;
  allowSimplified: boolean;
  preferredStrategies: GenerationStrategy[];
  outputFormat: OutputFormat;
  safeZone: SafeZone;
  dangerZones: DangerZone[];
  safeZonePromptText: string;
  visualSafezoneUrl?: string;
}

type AdFormatInput = Omit<CanvasResizeFormat, 'aspectRatio' | 'safeZonePromptText'>;

const DEFAULT_SAFE_ZONE: SafeZone = { top: 8, bottom: 92, left: 6, right: 94 };
const EXTREME_HORIZONTAL_SAFE_ZONE: SafeZone = { top: 14, bottom: 86, left: 4, right: 96 };
const VERTICAL_SAFE_ZONE: SafeZone = { top: 10, bottom: 86, left: 8, right: 92 };
const SKYSCRAPER_SAFE_ZONE: SafeZone = { top: 7, bottom: 93, left: 10, right: 90 };

const calculateAspectRatio = (width: number, height: number): string => {
  const divisor = greatestCommonDivisor(width, height);
  return `${width / divisor}:${height / divisor}`;
};

const greatestCommonDivisor = (a: number, b: number): number => {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const remainder = x % y;
    x = y;
    y = remainder;
  }
  return x || 1;
};

const buildSafeZonePrompt = (format: Omit<CanvasResizeFormat, 'safeZonePromptText'>): string => {
  const safeZone = format.safeZone;
  const dangerZones = format.dangerZones.length > 0
    ? format.dangerZones
        .map((zone) => `- ${zone.name}: top=${zone.top}%-${zone.bottom}%, left=${zone.left}%-${zone.right}%`)
        .join('\n')
    : '- No platform-specific danger zones are defined for this format.';

  return [
    `CONTENT PLACEMENT GUIDE for ${format.platform} ${format.label} (${format.width}x${format.height}).`,
    `- SAFE AREA: keep logos, text, CTAs and product within top=${safeZone.top}% to bottom=${safeZone.bottom}%, left=${safeZone.left}% to right=${safeZone.right}%.`,
    '- DANGER ZONES:',
    dangerZones,
    '- Background imagery must extend edge-to-edge; only critical content placement is constrained.',
  ].join('\n');
};

const defineFormat = (format: AdFormatInput): CanvasResizeFormat => {
  const withAspectRatio = {
    ...format,
    aspectRatio: calculateAspectRatio(format.width, format.height),
  };
  return {
    ...withAspectRatio,
    safeZonePromptText: buildSafeZonePrompt(withAspectRatio),
  };
};

export const AD_FORMATS: CanvasResizeFormat[] = [
  defineFormat({
    id: 'meta_1080x1080',
    label: 'Meta 1080x1080',
    platform: 'Meta',
    width: 1080,
    height: 1080,
    family: 'square',
    apiAspectRatio: '1:1',
    minLogoArea: 0.015,
    minProductArea: 0.08,
    allowSimplified: false,
    preferredStrategies: ['scaledMaster', 'layeredRecompose', 'smartCrop'],
    outputFormat: 'png',
    safeZone: DEFAULT_SAFE_ZONE,
    dangerZones: [{ name: 'Optional UI Overlays', top: 86, bottom: 100, left: 0, right: 100 }],
    visualSafezoneUrl: '/safezones/Meta9x16.jpg',
  }),
  defineFormat({
    id: 'meta_1080x1920',
    label: 'Meta 1080x1920',
    platform: 'Meta',
    width: 1080,
    height: 1920,
    family: 'vertical',
    apiAspectRatio: '9:16',
    minLogoArea: 0.012,
    minProductArea: 0.07,
    allowSimplified: false,
    preferredStrategies: ['layeredRecompose', 'scaledMaster', 'smartCrop'],
    outputFormat: 'png',
    safeZone: VERTICAL_SAFE_ZONE,
    dangerZones: [
      { name: 'Top UI', top: 0, bottom: 10, left: 0, right: 100 },
      { name: 'Bottom UI', top: 86, bottom: 100, left: 0, right: 100 },
    ],
    visualSafezoneUrl: '/safezones/Meta9x16.jpg',
  }),
  defineFormat({
    id: 'dv360_300x250',
    label: 'DV360 300x250',
    platform: 'DV360',
    width: 300,
    height: 250,
    family: 'square',
    apiAspectRatio: '1:1',
    minLogoArea: 0.018,
    minProductArea: 0.09,
    allowSimplified: false,
    preferredStrategies: ['scaledMaster', 'layeredRecompose', 'smartCrop'],
    outputFormat: 'png',
    safeZone: DEFAULT_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_336x280',
    label: 'DV360 336x280',
    platform: 'DV360',
    width: 336,
    height: 280,
    family: 'square',
    apiAspectRatio: '1:1',
    minLogoArea: 0.018,
    minProductArea: 0.09,
    allowSimplified: false,
    preferredStrategies: ['scaledMaster', 'layeredRecompose', 'smartCrop'],
    outputFormat: 'png',
    safeZone: DEFAULT_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_300x600',
    label: 'DV360 300x600',
    platform: 'DV360',
    width: 300,
    height: 600,
    family: 'vertical',
    apiAspectRatio: '1:4',
    minLogoArea: 0.014,
    minProductArea: 0.07,
    allowSimplified: false,
    preferredStrategies: ['layeredRecompose', 'scaledMaster', 'smartCrop'],
    outputFormat: 'png',
    safeZone: VERTICAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_160x600',
    label: 'DV360 160x600',
    platform: 'DV360',
    width: 160,
    height: 600,
    family: 'skyscraper',
    apiAspectRatio: '1:4',
    minLogoArea: 0.012,
    minProductArea: 0.055,
    allowSimplified: true,
    preferredStrategies: ['layeredRecompose', 'bannerRescue', 'smartCrop'],
    outputFormat: 'png',
    safeZone: SKYSCRAPER_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_120x600',
    label: 'DV360 120x600',
    platform: 'DV360',
    width: 120,
    height: 600,
    family: 'skyscraper',
    apiAspectRatio: '1:8',
    minLogoArea: 0.01,
    minProductArea: 0.045,
    allowSimplified: true,
    preferredStrategies: ['bannerRescue', 'layeredRecompose', 'smartCrop'],
    outputFormat: 'png',
    safeZone: SKYSCRAPER_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_728x90',
    label: 'DV360 728x90',
    platform: 'DV360',
    width: 728,
    height: 90,
    family: 'extremeHorizontal',
    apiAspectRatio: '8:1',
    minLogoArea: 0.01,
    minProductArea: 0.035,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_468x60',
    label: 'DV360 468x60',
    platform: 'DV360',
    width: 468,
    height: 60,
    family: 'extremeHorizontal',
    apiAspectRatio: '8:1',
    minLogoArea: 0.01,
    minProductArea: 0.03,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_320x50',
    label: 'DV360 320x50',
    platform: 'DV360',
    width: 320,
    height: 50,
    family: 'extremeHorizontal',
    apiAspectRatio: '8:1',
    minLogoArea: 0.009,
    minProductArea: 0.028,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'dv360_300x50',
    label: 'DV360 300x50',
    platform: 'DV360',
    width: 300,
    height: 50,
    family: 'extremeHorizontal',
    apiAspectRatio: '8:1',
    minLogoArea: 0.009,
    minProductArea: 0.026,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'web_1280x100',
    label: 'Web/App 1280x100',
    platform: 'Web/App',
    width: 1280,
    height: 100,
    family: 'ultraWide',
    apiAspectRatio: '8:1',
    minLogoArea: 0.008,
    minProductArea: 0.025,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'web_918x100',
    label: 'Web/App 918x100',
    platform: 'Web/App',
    width: 918,
    height: 100,
    family: 'ultraWide',
    apiAspectRatio: '8:1',
    minLogoArea: 0.009,
    minProductArea: 0.028,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'bannerRescue', 'scaledMaster'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'web_375x100',
    label: 'Web/App 375x100',
    platform: 'Web/App',
    width: 375,
    height: 100,
    family: 'moderateHorizontal',
    apiAspectRatio: '4:1',
    minLogoArea: 0.012,
    minProductArea: 0.04,
    allowSimplified: true,
    preferredStrategies: ['middleStrip', 'scaledMaster', 'bannerRescue'],
    outputFormat: 'png',
    safeZone: EXTREME_HORIZONTAL_SAFE_ZONE,
    dangerZones: [],
  }),
  defineFormat({
    id: 'web_360x156',
    label: 'Web/App 360x156',
    platform: 'Web/App',
    width: 360,
    height: 156,
    family: 'moderateHorizontal',
    apiAspectRatio: '21:9',
    minLogoArea: 0.014,
    minProductArea: 0.055,
    allowSimplified: false,
    preferredStrategies: ['scaledMaster', 'layeredRecompose', 'smartCrop'],
    outputFormat: 'png',
    safeZone: DEFAULT_SAFE_ZONE,
    dangerZones: [],
  }),
];

export const CANVAS_RESIZE_FORMATS = AD_FORMATS;

export const getAdFormatById = (id: string): CanvasResizeFormat | undefined =>
  AD_FORMATS.find((format) => format.id === id);

export const getFormatById = getAdFormatById;

export const buildCanvasResizePrompt = (format: CanvasResizeFormat, userFeedback?: string): string => {
  const isExtreme = format.family === 'extremeHorizontal' || format.family === 'ultraWide';
  const strategyInstruction = isExtreme
    ? 'Create a simplified master composition for an ultra-low banner. Keep only the product, logo/claim and clean campaign background. Use a central active strip and leave non-critical padding as sacrificable crop area.'
    : 'Create a high-fidelity master composition that preserves the original hierarchy and can be downscaled or cropped deterministically.';

  const prompt = `You are a professional advertising designer adapting an existing creative into ${format.label}.

TARGET:
- Final required output: ${format.width}x${format.height}px (${format.aspectRatio}).
- Family: ${format.family}.
- Preferred strategies: ${format.preferredStrategies.join(', ')}.

STRATEGY:
${strategyInstruction}

PRESERVATION:
- Preserve product identity, logo, brand colors, typography style and campaign intent.
- Do not invent new text, claims, prices or logos.
- Preserve text/logo as visual assets where possible; do not regenerate wording from scratch.

PLACEMENT:
${format.safeZonePromptText}

OUTPUT EXPECTATION:
- The model is creating a master/intermediate composition, not the final pixel-perfect export.
- The deterministic renderer will crop, pad, downscale and export the exact final size.
- No borders, watermarks, debug guides or visible safe-zone markers.`;

  if (!userFeedback?.trim()) {
    return prompt;
  }

  return `${prompt}\n\nADDITIONAL USER INSTRUCTIONS:\n${userFeedback}`;
};
