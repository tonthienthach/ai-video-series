import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessGuard } from "./common/access.guard";
import { SCRIPT_REPOSITORY_PORT } from "./domain/ports/script-repository.port";
import { JOB_REPOSITORY_PORT } from "./domain/ports/job-repository.port";
import { SCRIPT_EVALUATOR_PORT } from "./domain/ports/script-evaluator.port";
import { VIDEO_ENGINE_PORT } from "./domain/ports/video-engine.port";

import { JsonStoreRepository } from "./infrastructure/persistence/json-store.repository";
import { PrismaService } from "./infrastructure/persistence/prisma.service";
import { PrismaStoreRepository } from "./infrastructure/persistence/prisma-store.repository";
import { GeminiEvaluatorAdapter } from "./infrastructure/adapters/gemini-evaluator.adapter";
import { CoreEngineAdapter } from "./infrastructure/adapters/core-engine.adapter";
import { JobQueueService } from "./infrastructure/queue/job-queue.service";

import { ManageScriptsUseCase } from "./application/use-cases/manage-scripts.use-case";
import { EvaluateScriptUseCase } from "./application/use-cases/evaluate-script.use-case";
import { AdaptScriptUseCase } from "./application/use-cases/adapt-script.use-case";
import { RunEpisodeUseCase } from "./application/use-cases/run-episode.use-case";
import { RegenShotUseCase } from "./application/use-cases/regen-shot.use-case";
import { RenderEpisodeUseCase } from "./application/use-cases/render-episode.use-case";

import { HealthController } from "./presentation/controllers/health.controller";
import { PresetsController } from "./presentation/controllers/presets.controller";
import { ScriptsController } from "./presentation/controllers/scripts.controller";
import { EpisodesController } from "./presentation/controllers/episodes.controller";

const storeFactory = {
  provide: "ACTIVE_STORE_REPOSITORY",
  useFactory: (jsonRepo: JsonStoreRepository, prismaRepo: PrismaStoreRepository) => {
    if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
      console.log("[Storage] Using PostgreSQL (PrismaStoreRepository)");
      return prismaRepo;
    }
    console.log("[Storage] DATABASE_URL not set -> Using local JSON store (JsonStoreRepository)");
    return jsonRepo;
  },
  inject: [JsonStoreRepository, PrismaStoreRepository],
};

@Module({
  controllers: [
    HealthController,
    PresetsController,
    ScriptsController,
    EpisodesController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AccessGuard },
    PrismaService,
    JsonStoreRepository,
    PrismaStoreRepository,
    storeFactory,
    JobQueueService,
    { provide: SCRIPT_REPOSITORY_PORT, useExisting: "ACTIVE_STORE_REPOSITORY" },
    { provide: JOB_REPOSITORY_PORT, useExisting: "ACTIVE_STORE_REPOSITORY" },
    { provide: SCRIPT_EVALUATOR_PORT, useClass: GeminiEvaluatorAdapter },
    { provide: VIDEO_ENGINE_PORT, useClass: CoreEngineAdapter },
    ManageScriptsUseCase,
    EvaluateScriptUseCase,
    AdaptScriptUseCase,
    RunEpisodeUseCase,
    RegenShotUseCase,
    RenderEpisodeUseCase,
  ],
})
export class AppModule {}
