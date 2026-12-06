import { Inject, Injectable } from "@nestjs/common";
import {
  SCRIPT_REPOSITORY_PORT,
  ScriptRepositoryPort,
  SaveScriptInput,
} from "../../domain/ports/script-repository.port";

@Injectable()
export class ManageScriptsUseCase {
  constructor(
    @Inject(SCRIPT_REPOSITORY_PORT)
    private readonly scriptRepo: ScriptRepositoryPort
  ) {}

  list() {
    return this.scriptRepo.listScripts();
  }

  saveVersion(input: SaveScriptInput) {
    return this.scriptRepo.saveScriptVersion(input);
  }
}
