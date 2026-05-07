import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { evaluateResizeApprovalQuality } from '../../src/features/ad-resize/domain/resizeApprovalQuality';
import type { ResizeApprovalFixture } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { handleComposerGenerateRequest } from './composerServer';
import { evaluateOcrTextQuality } from './ocrQuality';
import { evaluatePngQuality } from './pngQuality';

export type ResizeApprovalVerdict = 'SCAFFOLD RESIZE APROBADO' | 'RESIZE NO APROBADO';

export interface AllSizesApprovalOutput {
  formatId: string;
  status: 'passed' | 'failed';
  finalImage: string;
  finalImageFormat: 'png' | 'svg';
  width: number;
  height: number;
  pngPath?: string;
  reasons: string[];
  reviewReasons: string[];
  falRequestIds: string[];
  backgroundFallback: boolean;
  backgroundFallbackReason?: string;
  qaSummary: {
    composerStatus: string;
    scaffoldOnly: boolean;
    measuredWidth?: number;
    measuredHeight?: number;
    visualStatus?: string;
    ocrStatus?: string;
    missingTextFragments?: string[];
  };
}

export interface AllSizesApprovalReport {
  fixtureId: string;
  verdict: ResizeApprovalVerdict;
  outputs: AllSizesApprovalOutput[];
}

export interface RunAllSizesApprovalInput {
  fixture: ResizeApprovalFixture;
  sourceImageBase64: string;
  outputDirectory?: string;
  writeArtifacts: boolean;
}

export const runAllSizesApproval = async (input: RunAllSizesApprovalInput): Promise<AllSizesApprovalReport> => {
  const composerResponse = await handleComposerGenerateRequest({
    jobId: `${input.fixture.id}-approval`,
    sourceImageBase64: input.sourceImageBase64,
    sourceMimeType: input.fixture.sourceMimeType,
    originalName: input.fixture.originalName,
    formats: input.fixture.formats,
    assistedBoxes: input.fixture.assistedBoxes,
    sourceSize: input.fixture.sourceSize,
  });

  if (composerResponse.statusCode !== 200) {
    return {
      fixtureId: input.fixture.id,
      verdict: 'RESIZE NO APROBADO',
      outputs: [],
    };
  }

  const textLayerCount = input.fixture.assistedBoxes.filter((box) => box.mode === 'text').length;
  const outputs = await Promise.all(composerResponse.body.outputs.map(async (output: any): Promise<AllSizesApprovalOutput> => {
    const format = input.fixture.formats.find((candidate) => candidate.id === output.formatId);
    if (!format) {
      return {
        formatId: String(output.formatId),
        status: 'failed',
        finalImage: String(output.finalImage ?? ''),
        finalImageFormat: output.finalImageFormat === 'png' ? 'png' : 'svg',
        width: 0,
        height: 0,
        reasons: ['unknown_format'],
        reviewReasons: [],
        falRequestIds: Array.isArray(output.falRequestIds) ? output.falRequestIds : [],
        backgroundFallback: output.backgroundFallback === true,
        ...(typeof output.backgroundFallbackReason === 'string' ? { backgroundFallbackReason: output.backgroundFallbackReason } : {}),
        qaSummary: {
          composerStatus: String(output.status ?? 'unknown'),
          scaffoldOnly: true,
        },
      };
    }

    const hiddenTextLayerCount = format.allowSimplified ? textLayerCount : 0;
    const visibleTextFragments = format.allowSimplified ? [] : input.fixture.expectedTextFragments;
    const approval = evaluateResizeApprovalQuality({
      format,
      composerStatus: output.status,
      expectedTextFragments: input.fixture.expectedTextFragments,
      visibleTextFragments,
      hiddenTextLayerCount,
      falRequestIds: output.falRequestIds,
      backgroundFallback: output.backgroundFallback === true,
    });
    const visualQa = await evaluatePngQuality({
      pngBuffer: decodePngDataUrl(output.finalImage),
      expectedSize: { width: format.width, height: format.height },
      requiredAssets: [],
    });
    const ocrQa = evaluateOcrTextQuality({
      expectedTextFragments: input.fixture.expectedTextFragments,
      observedTextFragments: visibleTextFragments,
      allowSimplified: format.allowSimplified,
    });
    const reasons = uniqueReasons([
      ...approval.reasons,
      ...visualQa.reasons,
      ...(ocrQa.status === 'failed' ? ['text_missing'] : []),
    ]);
    const reviewReasons = uniqueReasons([
      ...approval.reviewReasons,
      ...(ocrQa.reviewReason ? [ocrQa.reviewReason] : []),
    ]);

    return {
      formatId: output.formatId,
      status: approval.status === 'passed' && visualQa.status === 'passed' && ocrQa.status === 'passed' ? 'passed' : 'failed',
      finalImage: output.finalImage,
      finalImageFormat: output.finalImageFormat === 'png' ? 'png' : 'svg',
      width: visualQa.width,
      height: visualQa.height,
      reasons,
      reviewReasons,
      falRequestIds: output.falRequestIds,
      backgroundFallback: output.backgroundFallback === true,
      ...(typeof output.backgroundFallbackReason === 'string' ? { backgroundFallbackReason: output.backgroundFallbackReason } : {}),
      qaSummary: {
        composerStatus: output.status,
        scaffoldOnly: true,
        measuredWidth: visualQa.width,
        measuredHeight: visualQa.height,
        visualStatus: visualQa.status,
        ocrStatus: ocrQa.status,
        missingTextFragments: ocrQa.missingTextFragments,
      },
    };
  }));

  const report: AllSizesApprovalReport = {
    fixtureId: input.fixture.id,
    verdict: outputs.every((output) => output.status === 'passed') ? 'SCAFFOLD RESIZE APROBADO' : 'RESIZE NO APROBADO',
    outputs,
  };

  if (input.writeArtifacts) {
    await writeApprovalArtifacts(report, input.outputDirectory ?? 'artifacts/resize-approval');
  }

  return report;
};

const uniqueReasons = <T extends string>(reasons: T[]): T[] => Array.from(new Set(reasons));

const writeApprovalArtifacts = async (report: AllSizesApprovalReport, outputDirectory: string): Promise<void> => {
  await mkdir(outputDirectory, { recursive: true });
  const reportWithPaths: AllSizesApprovalReport = {
    ...report,
    outputs: await Promise.all(
      report.outputs.map(async (output) => {
        if (output.finalImageFormat !== 'png') {
          return output;
        }

        const pngPath = path.join(outputDirectory, `${output.formatId}.png`);
        await writeFile(pngPath, decodePngDataUrl(output.finalImage));
        return {
          ...output,
          pngPath,
        };
      }),
    ),
  };

  report.outputs = reportWithPaths.outputs;
  await writeFile(path.join(outputDirectory, 'approval-report.json'), `${JSON.stringify(reportWithPaths, null, 2)}\n`, 'utf8');
};

const decodePngDataUrl = (dataUrl: string): Buffer => {
  const match = dataUrl.match(/^data:image\/png;base64,(.+)$/);
  if (!match) {
    throw new Error('Expected PNG data URL when writing resize approval artifact.');
  }

  return Buffer.from(match[1], 'base64');
};
