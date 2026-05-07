import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import sharp from 'sharp';

import { XIAOMI_RESIZE_FIXTURE } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { runAllSizesApproval } from './allSizesApproval';

export interface LiveXiaomiSmokeConfig {
  ready: boolean;
  missing: string[];
  outputDirectory: string;
}

const REQUIRED_ENV = [
  'AWS_REGION',
  'AD_RESIZE_ARTIFACT_BUCKET',
  'FAL_KEY',
  'RUNPOD_API_KEY',
  'RUNPOD_ENDPOINT_ID',
] as const;

export const getLiveXiaomiSmokeConfig = (env: Record<string, string | undefined> = process.env): LiveXiaomiSmokeConfig => {
  const missing = REQUIRED_ENV.filter((key) => !env[key]?.trim());
  return {
    ready: missing.length === 0,
    missing,
    outputDirectory: env.AD_RESIZE_SMOKE_OUTPUT_DIR?.trim() || 'artifacts/resize-approval-live/xiaomi-redmi-note-15-pro',
  };
};

export const runLiveXiaomiSmoke = async (): Promise<void> => {
  const config = getLiveXiaomiSmokeConfig();
  if (!config.ready) {
    throw new Error(`Missing live smoke configuration: ${config.missing.join(', ')}`);
  }

  await mkdir(config.outputDirectory, { recursive: true });
  const sourceImageBase64 = await loadOrCreateSourceBase64();
  const report = await runAllSizesApproval({
    fixture: XIAOMI_RESIZE_FIXTURE,
    sourceImageBase64,
    outputDirectory: config.outputDirectory,
    writeArtifacts: true,
  });

  await writeFile(
    path.join(config.outputDirectory, 'live-smoke-summary.json'),
    `${JSON.stringify({
      fixtureId: report.fixtureId,
      verdict: report.verdict,
      outputs: report.outputs.length,
      generatedAt: new Date().toISOString(),
    }, null, 2)}\n`,
    'utf8',
  );

  if (report.outputs.length !== XIAOMI_RESIZE_FIXTURE.formats.length) {
    throw new Error(`Expected ${XIAOMI_RESIZE_FIXTURE.formats.length} outputs, got ${report.outputs.length}.`);
  }
}

const loadOrCreateSourceBase64 = async (): Promise<string> => {
  const sourcePath = process.env.AD_RESIZE_SMOKE_SOURCE_PATH?.trim();
  if (sourcePath) {
    return (await readFile(sourcePath)).toString('base64');
  }

  const buffer = await sharp({
    create: {
      width: XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      height: XIAOMI_RESIZE_FIXTURE.sourceSize.height,
      channels: 4,
      background: '#ffffff',
    },
  })
    .png()
    .toBuffer();
  return buffer.toString('base64');
};

if (import.meta.url === `file://${process.argv[1]}`) {
  runLiveXiaomiSmoke().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
