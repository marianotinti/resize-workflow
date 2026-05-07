import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import type {
  ArtifactStore,
  CreateArtifactUrlInput,
  PutImageBufferInput,
  ReadableArtifactRef,
  WritableArtifactRef,
} from './artifactStore';

type S3Command = GetObjectCommand | PutObjectCommand;
type S3LikeClient = Pick<S3Client, 'send'>;
type S3Signer = (
  client: S3LikeClient,
  command: S3Command,
  options: { expiresIn: number },
) => Promise<string>;

export interface S3ArtifactConfig {
  bucket?: string;
  prefix?: string;
  region?: string;
}

export interface S3ArtifactStoreOptions extends S3ArtifactConfig {
  client?: S3LikeClient;
  signer?: S3Signer;
  expiresInSeconds?: number;
}

export interface RequiredS3ArtifactConfig {
  bucket: string;
  prefix: string;
  region: string;
}

const DEFAULT_EXPIRES_IN_SECONDS = 60 * 60;

export const requireS3ArtifactConfig = (config: S3ArtifactConfig): RequiredS3ArtifactConfig => {
  const bucket = config.bucket?.trim();
  const region = config.region?.trim();
  const prefix = normalizePrefix(config.prefix ?? '');

  if (!bucket) {
    throw new Error('AD_RESIZE_ARTIFACT_BUCKET is required for S3 resize artifacts.');
  }
  if (!region) {
    throw new Error('AWS_REGION is required for S3 resize artifacts.');
  }

  return { bucket, prefix, region };
};

export const createS3ArtifactStore = (options: S3ArtifactStoreOptions = {}): ArtifactStore => {
  const config = requireS3ArtifactConfig({
    bucket: options.bucket ?? process.env.AD_RESIZE_ARTIFACT_BUCKET,
    prefix: options.prefix ?? process.env.AD_RESIZE_ARTIFACT_PREFIX,
    region: options.region ?? process.env.AWS_REGION,
  });
  const client = options.client ?? new S3Client({ region: config.region });
  const signer = options.signer ?? ((s3Client, command, signingOptions) => getSignedUrl(s3Client as S3Client, command, signingOptions));
  const expiresIn = options.expiresInSeconds ?? DEFAULT_EXPIRES_IN_SECONDS;

  return {
    async putImageBuffer(input: PutImageBufferInput): Promise<ReadableArtifactRef> {
      const ref = buildArtifactRef(config.bucket, objectKey(config.prefix, input.jobId, input.fileName), input.contentType);
      await client.send(
        new PutObjectCommand({
          Bucket: ref.bucket,
          Key: ref.key,
          Body: input.buffer,
          ContentType: ref.contentType,
        }),
      );

      return {
        ...ref,
        readUrl: await signer(client, new GetObjectCommand({ Bucket: ref.bucket, Key: ref.key }), { expiresIn }),
      };
    },
    async createReadUrl(input: CreateArtifactUrlInput): Promise<ReadableArtifactRef> {
      const ref = buildArtifactRef(config.bucket, objectKey(config.prefix, input.jobId, input.fileName), input.contentType);
      return {
        ...ref,
        readUrl: await signer(client, new GetObjectCommand({ Bucket: ref.bucket, Key: ref.key }), { expiresIn }),
      };
    },
    async createWriteUrl(input: CreateArtifactUrlInput): Promise<WritableArtifactRef> {
      const ref = buildArtifactRef(config.bucket, objectKey(config.prefix, input.jobId, input.fileName), input.contentType);
      return {
        ...ref,
        writeUrl: await signer(
          client,
          new PutObjectCommand({ Bucket: ref.bucket, Key: ref.key, ContentType: ref.contentType }),
          { expiresIn },
        ),
      };
    },
  };
};

const buildArtifactRef = (bucket: string, key: string, contentType: PutImageBufferInput['contentType']) => ({
  bucket,
  key,
  s3Uri: `s3://${bucket}/${key}`,
  contentType,
});

const objectKey = (prefix: string, jobId: string, fileName: string): string => {
  const safeJobId = sanitizeSegment(jobId, 'job');
  const safeFileName = sanitizeFileName(fileName);
  return [prefix, safeJobId, safeFileName].filter(Boolean).join('/');
};

const normalizePrefix = (prefix: string): string =>
  prefix
    .trim()
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((segment) => sanitizeSegment(segment, 'artifacts'))
    .join('/');

const sanitizeSegment = (value: string, fallback: string): string => {
  const sanitized = value.trim().replace(/[^a-zA-Z0-9._=-]+/g, '-').replace(/^-+|-+$/g, '');
  return sanitized || fallback;
};

const sanitizeFileName = (fileName: string): string => {
  const baseName = fileName.trim().split('/').pop()?.split('\\').pop() ?? '';
  const sanitized = baseName.replace(/[^a-zA-Z0-9._=-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!sanitized) {
    throw new Error('Artifact fileName must contain a safe file name.');
  }
  return sanitized;
};
