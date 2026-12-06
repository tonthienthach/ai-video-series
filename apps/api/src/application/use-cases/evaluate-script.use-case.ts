import { Inject, Injectable } from "@nestjs/common";
import {
  SCRIPT_EVALUATOR_PORT,
  ScriptEvaluatorPort,
  EvaluateScriptInput,
} from "../../domain/ports/script-evaluator.port";
import { ScriptEvaluation } from "../../domain/entities/evaluation.entity";

@Injectable()
export class EvaluateScriptUseCase {
  constructor(
    @Inject(SCRIPT_EVALUATOR_PORT)
    private readonly evaluator: ScriptEvaluatorPort
  ) {}

  execute(input: EvaluateScriptInput): Promise<ScriptEvaluation> {
    return this.evaluator.evaluate(input);
  }
}
