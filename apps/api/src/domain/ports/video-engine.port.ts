export const VIDEO_ENGINE_PORT = Symbol("VIDEO_ENGINE_PORT");

export interface ApiKeysInput {
  geminiApiKey?: string;
  cfAccountId?: string;
  cfApiToken?: string;
  ttsProvider?: string;
  vbeeToken?: string;
  vbeeAppId?: string;
}

export interface AdaptScriptInput {
  seriesName: string;
  episodeName: string;
  scriptContent: string;
  characters?: Record<string, any>;
  apiKeys?: ApiKeysInput;
}

export interface EnqueuePipelineInput {
  jobId: string;
  seriesName: string;
  episodeName: string;
  scriptContent?: string;
  styleGuide: Record<string, any>;
  characters: Record<string, any>;
  bgmPath?: string | null;
  stage?: string;
  humanReview?: boolean;
  autoAdaptStorytelling?: boolean;
  regenImageId?: number;
  regenAudioId?: number;
  apiKeys?: ApiKeysInput;
}

export interface VideoEnginePort {
  getEpisodeDir(seriesName: string, episodeName: string): string;
  adaptScript(input: AdaptScriptInput): Promise<string>;
  enqueuePipeline(input: EnqueuePipelineInput): void;
}
