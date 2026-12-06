import { Inject, Injectable } from "@nestjs/common";
import {
  VIDEO_ENGINE_PORT,
  VideoEnginePort,
  AdaptScriptInput,
} from "../../domain/ports/video-engine.port";

@Injectable()
export class AdaptScriptUseCase {
  constructor(
    @Inject(VIDEO_ENGINE_PORT)
    private readonly engine: VideoEnginePort
  ) {}

  execute(input: AdaptScriptInput): Promise<string> {
    return this.engine.adaptScript(input);
  }
}
