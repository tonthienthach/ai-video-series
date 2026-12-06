import { ScriptEvaluation } from "../entities/evaluation.entity";

export const SCRIPT_EVALUATOR_PORT = Symbol("SCRIPT_EVALUATOR_PORT");

export interface EvaluateScriptInput {
  scriptContent: string;
  styleGuide?: Record<string, any>;
  characters?: Record<string, any>;
  geminiApiKey?: string;
}

export interface ScriptEvaluatorPort {
  evaluate(input: EvaluateScriptInput): Promise<ScriptEvaluation>;
}
