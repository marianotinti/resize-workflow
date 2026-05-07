import type { CanvasResizeFormat } from '../../src/features/ad-resize/domain/adFormats';
import { chooseBackgroundStrategy } from '../../src/features/ad-resize/domain/backgroundStrategy';
import { evaluateComposerQuality } from '../../src/features/ad-resize/domain/composerQuality';
import type { LayeredRenderOutput } from '../../src/features/ad-resize/domain/layeredRenderer';
import type { LayeredLayoutPlan } from '../../src/features/ad-resize/domain/layoutSolver';
import { solveLayeredLayout } from '../../src/features/ad-resize/domain/layoutSolver';
import {
  buildSceneGraphFromBoxes,
  getSceneGraphReadiness,
  type SceneElementRole,
} from '../../src/features/ad-resize/domain/sceneGraph';
import type { UserBoundingBox } from '../../src/types/layers';

export interface ComposerJobRequest {
  jobId: string;
  originalName: string;
  sourceImageBase64: string;
  sourceMimeType: string;
  formats: CanvasResizeFormat[];
  assistedBoxes: UserBoundingBox[];
  sourceSize: { width: number; height: number };
  assistedAssetSources?: Record<string, string>;
}

export interface PreparedBackground {
  imageUrl: string;
  falRequestIds: string[];
  fallback?: boolean;
  fallbackReason?: string;
}

export interface ComposerDependencies {
  uploadSource(input: {
    base64: string;
    mimeType: string;
    fileName: string;
  }): Promise<string>;
  prepareBackground(input: {
    sourceImageUrl: string;
    strategy: ReturnType<typeof chooseBackgroundStrategy>;
  }): Promise<PreparedBackground>;
  render(layout: LayeredLayoutPlan): Promise<LayeredRenderOutput>;
}

export interface ComposerOutput {
  formatId: string;
  status: 'passed' | 'failed';
  finalImage: string;
  finalImageFormat: 'png' | 'svg';
  falRequestIds: string[];
  backgroundFallback: boolean;
  backgroundFallbackReason?: string;
  qa: ReturnType<typeof evaluateComposerQuality>;
}

export interface ComposerJobManifest {
  jobId: string;
  originalName: string;
  outputs: Array<{
    formatId: string;
    status: ComposerOutput['status'];
    falRequestIds: string[];
  }>;
}

export interface ComposerJobResult {
  jobId: string;
  status: 'completed' | 'needs_review';
  outputs: ComposerOutput[];
  manifest: ComposerJobManifest;
  missingCriticalRoles: SceneElementRole[];
}

export const runComposerJob = async (
  request: ComposerJobRequest,
  dependencies: ComposerDependencies,
): Promise<ComposerJobResult> => {
  const sourceImageUrl = await dependencies.uploadSource({
    base64: request.sourceImageBase64,
    mimeType: request.sourceMimeType,
    fileName: request.originalName,
  });
  const sceneGraph = buildSceneGraphFromBoxes({
    jobId: request.jobId,
    source: {
      width: request.sourceSize.width,
      height: request.sourceSize.height,
      imageUrl: sourceImageUrl,
    },
    boxes: request.assistedBoxes,
    assetSources: request.assistedAssetSources,
  });
  const readiness = getSceneGraphReadiness(sceneGraph);

  if (readiness.status === 'needs_assisted_assets') {
    return {
      jobId: request.jobId,
      status: 'needs_review',
      outputs: [],
      manifest: {
        jobId: request.jobId,
        originalName: request.originalName,
        outputs: [],
      },
      missingCriticalRoles: readiness.missingCriticalRoles,
    };
  }

  const outputs: ComposerOutput[] = [];
  for (const format of request.formats) {
    const backgroundStrategy = chooseBackgroundStrategy(format, sceneGraph);
    const preparedBackground = await dependencies.prepareBackground({
      sourceImageUrl,
      strategy: backgroundStrategy,
    });
    const layout = solveLayeredLayout(format, sceneGraph);
    const layoutWithPreparedBackground = {
      ...layout,
      layers: layout.layers.map((layer) =>
        layer.role === 'background' ? { ...layer, sourceUrl: preparedBackground.imageUrl } : layer,
      ),
    };
    const render = await dependencies.render(layoutWithPreparedBackground);
    const qa = evaluateComposerQuality({
      layout: layoutWithPreparedBackground,
      actualSize: { width: render.width, height: render.height },
      requiredRoles: ['product', 'logo'],
      traceability: {
        jobId: request.jobId,
        falRequestIds: preparedBackground.falRequestIds,
        backgroundFallback: preparedBackground.fallback === true,
      },
    });

    outputs.push({
      formatId: format.id,
      status: qa.status,
      finalImage: render.dataUrl,
      finalImageFormat: render.mimeType === 'image/png' ? 'png' : 'svg',
      falRequestIds: preparedBackground.falRequestIds,
      backgroundFallback: preparedBackground.fallback === true,
      ...(preparedBackground.fallbackReason ? { backgroundFallbackReason: preparedBackground.fallbackReason } : {}),
      qa,
    });
  }

  return {
    jobId: request.jobId,
    status: outputs.every((output) => output.status === 'passed') ? 'completed' : 'needs_review',
    outputs,
    manifest: {
      jobId: request.jobId,
      originalName: request.originalName,
      outputs: outputs.map((output) => ({
        formatId: output.formatId,
        status: output.status,
        falRequestIds: output.falRequestIds,
      })),
    },
    missingCriticalRoles: [],
  };
};
