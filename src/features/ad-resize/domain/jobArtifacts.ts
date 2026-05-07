import type { CanvasResizeFormat } from './adFormats';
import type { GenerationPlan } from './generationPlan';

export const RESIZE_JOB_STATES = [
  'queued',
  'analyzing',
  'extracting_assets',
  'generating_masters',
  'rendering_outputs',
  'qa',
  'completed',
  'needs_review',
  'failed',
] as const;

export type ResizeJobState = (typeof RESIZE_JOB_STATES)[number];

export interface JobArtifactPaths {
  original: string;
  assetsPrefix: string;
  master: string;
  output: string;
  generationPlan: string;
  qaReport: string;
}

export interface PlannedJobOutput {
  formatId: string;
  label: string;
  width: number;
  height: number;
  status: ResizeJobState;
  plan: GenerationPlan;
  artifacts: JobArtifactPaths;
}

export interface ResizeJobManifest {
  jobId: string;
  originalName: string;
  status: ResizeJobState;
  outputs: PlannedJobOutput[];
}

export const getJobArtifactPaths = (jobId: string, formatId: string): JobArtifactPaths => ({
  original: `${jobId}/original/original.jpg`,
  assetsPrefix: `${jobId}/assets/`,
  master: `${jobId}/masters/${formatId}.png`,
  output: `${jobId}/outputs/${formatId}.png`,
  generationPlan: `${jobId}/metadata/generation_plan.json`,
  qaReport: `${jobId}/metadata/qa_report.json`,
});

export const buildResizeJobManifest = (input: {
  jobId: string;
  originalName: string;
  formats: CanvasResizeFormat[];
  plans: GenerationPlan[];
}): ResizeJobManifest => {
  const plansByFormatId = new Map(input.plans.map((plan) => [plan.formatId, plan]));

  return {
    jobId: input.jobId,
    originalName: input.originalName,
    status: 'queued',
    outputs: input.formats.map((format) => {
      const plan = plansByFormatId.get(format.id);
      if (!plan) {
        throw new Error(`Missing generation plan for format ${format.id}`);
      }

      return {
        formatId: format.id,
        label: format.label,
        width: format.width,
        height: format.height,
        status: 'queued',
        plan,
        artifacts: getJobArtifactPaths(input.jobId, format.id),
      };
    }),
  };
};
