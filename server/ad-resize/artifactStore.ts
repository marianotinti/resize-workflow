export type ImageContentType = 'image/png' | 'image/jpeg';

export interface ArtifactObjectRef {
  bucket: string;
  key: string;
  s3Uri: string;
  contentType: ImageContentType;
}

export interface ReadableArtifactRef extends ArtifactObjectRef {
  readUrl: string;
}

export interface WritableArtifactRef extends ArtifactObjectRef {
  writeUrl: string;
}

export interface PutImageBufferInput {
  jobId: string;
  fileName: string;
  contentType: ImageContentType;
  buffer: Uint8Array;
}

export interface CreateArtifactUrlInput {
  jobId: string;
  fileName: string;
  contentType: ImageContentType;
}

export interface ArtifactStore {
  putImageBuffer(input: PutImageBufferInput): Promise<ReadableArtifactRef>;
  createReadUrl(input: CreateArtifactUrlInput): Promise<ReadableArtifactRef>;
  createWriteUrl(input: CreateArtifactUrlInput): Promise<WritableArtifactRef>;
}
