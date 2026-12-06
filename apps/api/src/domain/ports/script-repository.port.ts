import { ScriptEntity, ScriptVersion } from "../entities/script.entity";
import { ScriptEvaluation } from "../entities/evaluation.entity";

export const SCRIPT_REPOSITORY_PORT = Symbol("SCRIPT_REPOSITORY_PORT");

export interface SaveScriptInput {
  id?: string;
  seriesName: string;
  title: string;
  content: string;
  score?: ScriptEvaluation | null;
}

export interface ScriptRepositoryPort {
  listScripts(): Promise<ScriptEntity[]>;
  saveScriptVersion(
    input: SaveScriptInput
  ): Promise<{ script: ScriptEntity; version: ScriptVersion }>;
}
