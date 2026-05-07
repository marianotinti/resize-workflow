import type { ApiAspectRatio } from './adFormats';

export type ImageProvider = 'gemini' | 'openai';

export interface ProviderCapability {
  provider: ImageProvider;
  supportedAspectRatios: ApiAspectRatio[];
  maxSidePx: number;
  minPixels: number;
  maxPixels: number;
  requiresMultipleOf16: boolean;
  supportsExtremeRatios: boolean;
  supportsCompressionControl: boolean;
  preferredUse: string;
}

export const PROVIDER_CAPABILITIES: Record<ImageProvider, ProviderCapability> = {
  gemini: {
    provider: 'gemini',
    supportedAspectRatios: ['1:1', '4:5', '9:16', '16:9', '21:9', '4:1', '8:1', '1:4', '1:8'],
    maxSidePx: 2048,
    minPixels: 1,
    maxPixels: 4_194_304,
    requiresMultipleOf16: false,
    supportsExtremeRatios: true,
    supportsCompressionControl: false,
    preferredUse: 'Extreme horizontal/vertical masters and fast volume recomposition.',
  },
  openai: {
    provider: 'openai',
    supportedAspectRatios: ['1:1', '4:5', '9:16', '16:9', '3:2', '4:3', '3:4'],
    maxSidePx: 3840,
    minPixels: 655_360,
    maxPixels: 8_294_400,
    requiresMultipleOf16: true,
    supportsExtremeRatios: false,
    supportsCompressionControl: true,
    preferredUse: 'Moderate custom-size masters with high-fidelity reference handling.',
  },
};

export const isRatioSupportedByProvider = (provider: ImageProvider, aspectRatio: ApiAspectRatio): boolean =>
  PROVIDER_CAPABILITIES[provider].supportedAspectRatios.includes(aspectRatio);
