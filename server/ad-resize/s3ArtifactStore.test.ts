import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createS3ArtifactStore, requireS3ArtifactConfig } from './s3ArtifactStore';

describe('requireS3ArtifactConfig', () => {
  it('rejects missing bucket or region before creating artifact URLs', () => {
    assert.throws(
      () => requireS3ArtifactConfig({ bucket: '', region: 'us-east-1' }),
      /AD_RESIZE_ARTIFACT_BUCKET is required/,
    );
    assert.throws(
      () => requireS3ArtifactConfig({ bucket: 'resize-artifacts', region: '' }),
      /AWS_REGION is required/,
    );
  });
});

describe('createS3ArtifactStore', () => {
  it('uploads image buffers under a stable prefix and returns traceable presigned read URLs', async () => {
    const sentCommands: Array<{ name: string; input: Record<string, unknown> }> = [];
    const client = {
      send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sentCommands.push({ name: command.constructor.name, input: command.input });
        return {};
      },
    };
    const signedCommands: Array<{ name: string; input: Record<string, unknown>; expiresIn: number }> = [];
    const store = createS3ArtifactStore({
      bucket: 'resize-artifacts',
      prefix: 'jobs',
      region: 'us-east-1',
      client,
      signer: async (_client, command, options) => {
        signedCommands.push({
          name: command.constructor.name,
          input: command.input,
          expiresIn: options.expiresIn,
        });
        return `https://signed.example/${command.input.Key}?expires=${options.expiresIn}`;
      },
    });

    const artifact = await store.putImageBuffer({
      jobId: 'xiaomi-approval',
      fileName: 'source.png',
      contentType: 'image/png',
      buffer: Buffer.from('png-bytes'),
    });

    assert.equal(sentCommands.length, 1);
    assert.equal(sentCommands[0].name, 'PutObjectCommand');
    assert.equal(sentCommands[0].input.Bucket, 'resize-artifacts');
    assert.equal(sentCommands[0].input.Key, 'jobs/xiaomi-approval/source.png');
    assert.equal(sentCommands[0].input.ContentType, 'image/png');
    assert.equal(artifact.s3Uri, 's3://resize-artifacts/jobs/xiaomi-approval/source.png');
    assert.equal(artifact.key, 'jobs/xiaomi-approval/source.png');
    assert.equal(artifact.contentType, 'image/png');
    assert.equal(artifact.readUrl, 'https://signed.example/jobs/xiaomi-approval/source.png?expires=3600');
    assert.deepEqual(signedCommands.map((command) => command.name), ['GetObjectCommand']);
  });

  it('creates presigned write URLs without uploading bytes through Node', async () => {
    const store = createS3ArtifactStore({
      bucket: 'resize-artifacts',
      prefix: 'jobs',
      region: 'us-east-1',
      client: { send: async () => ({}) },
      signer: async (_client, command, options) => `https://signed.example/${command.input.Key}?write=${options.expiresIn}`,
      expiresInSeconds: 900,
    });

    const writeTarget = await store.createWriteUrl({
      jobId: 'xiaomi-approval',
      fileName: 'runpod-cutout.png',
      contentType: 'image/png',
    });

    assert.equal(writeTarget.s3Uri, 's3://resize-artifacts/jobs/xiaomi-approval/runpod-cutout.png');
    assert.equal(writeTarget.writeUrl, 'https://signed.example/jobs/xiaomi-approval/runpod-cutout.png?write=900');
  });
});
