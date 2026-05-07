import { getProviderAccessPolicy } from '../features/ad-resize/domain/securityPolicy';

export interface RuntimeConfig {
  googleApiKey?: string;
  generationApiBaseUrl?: string;
  isDirectProviderMode: boolean;
}

const emptyToUndefined = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

export const getRuntimeConfig = (): RuntimeConfig => {
  const generationApiBaseUrl = emptyToUndefined(import.meta.env.VITE_GENERATION_API_BASE_URL);
  const directModeEnabled = import.meta.env.DEV && import.meta.env.VITE_ENABLE_DIRECT_PROVIDER_MODE === 'true';
  const policy = getProviderAccessPolicy({
    isProduction: import.meta.env.PROD,
    enableDirectProviderMode: directModeEnabled,
    generationApiBaseUrl,
    googleApiKey: emptyToUndefined(import.meta.env.VITE_GOOGLE_API_KEY),
  });

  return {
    generationApiBaseUrl: policy.generationApiBaseUrl,
    googleApiKey: policy.googleApiKey,
    isDirectProviderMode: policy.allowDirectProviderCalls,
  };
};

export const getProviderUnavailableMessage = (config: RuntimeConfig): string => {
  if (config.generationApiBaseUrl) {
    return 'El backend de generación no está disponible. Revisá VITE_GENERATION_API_BASE_URL.';
  }

  if (import.meta.env.PROD) {
    return 'Falta configurar un backend de generación server-owned. No se permiten API keys en el frontend de producción.';
  }

  return 'Configurá VITE_GENERATION_API_BASE_URL o habilitá VITE_ENABLE_DIRECT_PROVIDER_MODE=true con VITE_GOOGLE_API_KEY solo para desarrollo local.';
};
