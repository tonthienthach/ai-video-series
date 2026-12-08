export type JobStatus =
  | "queued"
  | "running"
  | "awaiting_human_review"
  | "completed"
  | "failed";

export const ACTIVE_JOB_STATUSES: JobStatus[] = ["queued", "running"];

export interface EpisodeOutputs {
  finalVideoUrl: string | null;
  cleanVideoUrl: string | null;
  srtUrl: string | null;
  comparisonReportUrl: string | null;
  storyboard: Array<Record<string, any>> | null;
  mediaBaseUrl: string;
}

export interface EpisodeJobEntity {
  id: string;
  seriesName: string;
  episodeName: string;
  scriptId: string;
  scriptVersionId: string;
  styleGuide: Record<string, any>;
  characters: Record<string, any>;
  bgmPath: string | null;
  humanReview: boolean;
  autoAdaptStorytelling: boolean;
  status: JobStatus;
  stage: string;
  progress: number;
  logs: string[];
  outputs: EpisodeOutputs | null;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
}
