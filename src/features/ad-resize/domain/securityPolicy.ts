export type ProviderAccessMode = 'serverOwned' | 'directDevOnly' | 'unavailable';

export interface ProviderAccessPolicyInput {
  isProduction: boolean;
  enableDirectProviderMode: boolean;
  generationApiBaseUrl?: string;
  googleApiKey?: string;
}

export interface ProviderAccessPolicy {
  mode: ProviderAccessMode;
  allowDirectProviderCalls: boolean;
  generationApiBaseUrl?: string;
  googleApiKey?: string;
}

const DISALLOWED_CLIENT_SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/,
  /sk-(?:proj-)?[0-9A-Za-z_-]{10,}/,
  /rk-[0-9A-Za-z_-]{10,}/,
];

export const hasDisallowedClientSecret = (source: string): boolean =>
  DISALLOWED_CLIENT_SECRET_PATTERNS.some((pattern) => pattern.test(source));

export const assertNoClientSecrets = (filePath: string, source: string): void => {
  if (hasDisallowedClientSecret(source)) {
    throw new Error(`Literal provider secret found in ${filePath}. Move provider credentials to the server.`);
  }
};

export const getProviderAccessPolicy = (input: ProviderAccessPolicyInput): ProviderAccessPolicy => {
  if (input.generationApiBaseUrl) {
    return {
      mode: 'serverOwned',
      allowDirectProviderCalls: false,
      generationApiBaseUrl: input.generationApiBaseUrl,
    };
  }

  if (!input.isProduction && input.enableDirectProviderMode && input.googleApiKey) {
    return {
      mode: 'directDevOnly',
      allowDirectProviderCalls: true,
      googleApiKey: input.googleApiKey,
    };
  }

  return {
    mode: input.isProduction ? 'serverOwned' : 'unavailable',
    allowDirectProviderCalls: false,
  };
};
