import { ScriptEvaluation } from "./evaluation.entity";

export interface ScriptVersion {
  versionId: string;
  versionNumber: number;
  content: string;
  score: ScriptEvaluation | null;
  createdAt: string;
}

export interface ScriptEntity {
  id: string;
  seriesName: string;
  title: string;
  latestVersionId: string;
  versions: ScriptVersion[];
  createdAt: string;
  updatedAt: string;
}
