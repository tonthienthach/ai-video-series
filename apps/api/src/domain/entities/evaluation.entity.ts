export interface ScriptEvaluation {
  total_score: number;
  verdict: "READY_FOR_PREPARE" | "NEEDS_ADAPTATION";
  breakdown: {
    pacing: number;
    narrative_flow: number;
    visual_stillness: number;
    character_consistency: number;
    tts_readability: number;
  };
  estimated_shots: number;
  estimated_duration_minutes: number;
  warnings: string[];
  suggestions: string[];
}
