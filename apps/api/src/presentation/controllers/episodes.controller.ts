import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Sse,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Observable } from "rxjs";
import {
  JOB_REPOSITORY_PORT,
  JobRepositoryPort,
} from "../../domain/ports/job-repository.port";
import { JobQueueService } from "../../infrastructure/queue/job-queue.service";
import { RunEpisodeUseCase } from "../../application/use-cases/run-episode.use-case";
import { RegenShotUseCase } from "../../application/use-cases/regen-shot.use-case";
import { RenderEpisodeUseCase } from "../../application/use-cases/render-episode.use-case";

@Controller()
export class EpisodesController {
  constructor(
    @Inject(JOB_REPOSITORY_PORT)
    private readonly jobRepo: JobRepositoryPort,
    private readonly queue: JobQueueService,
    private readonly runEpisode: RunEpisodeUseCase,
    private readonly regenShot: RegenShotUseCase,
    private readonly renderEpisode: RenderEpisodeUseCase
  ) {}

  @Get("jobs")
  async listJobs() {
    const jobs = await this.jobRepo.listJobs();
    return { jobs };
  }

  @Get("jobs/:id")
  async getJob(@Param("id") id: string) {
    const job = await this.jobRepo.getJob(id);
    if (!job) throw new NotFoundException("Không tìm thấy job.");
    return { job };
  }

  @Sse("jobs/:id/events")
  events(@Param("id") id: string): Observable<MessageEvent> {
    return this.queue.getStream(id);
  }

  @Post("episodes/run")
  @HttpCode(202)
  @UseInterceptors(FileInterceptor("bgmFile"))
  async run(@Body() body: any, @UploadedFile() bgmFile?: any) {
    const payload =
      typeof body?.payload === "string" ? JSON.parse(body.payload) : body || {};

    if (!payload?.scriptContent?.trim()) {
      throw new BadRequestException("Thiếu nội dung kịch bản.");
    }

    const job = await this.runEpisode.execute({
      scriptId: payload.scriptId,
      seriesName: payload.seriesName || "custom-series",
      episodeName: payload.episodeName || "tap_01",
      scriptContent: payload.scriptContent,
      styleGuide: payload.styleGuide || {},
      characters: payload.characters || {},
      humanReview: Boolean(payload.humanReview),
      autoAdaptStorytelling: payload.autoAdaptStorytelling !== false,
      stage: payload.stage || "auto",
      apiKeys: payload.apiKeys || {},
      bgmFile: bgmFile
        ? { originalname: bgmFile.originalname, buffer: bgmFile.buffer }
        : undefined,
    });

    return { job };
  }

  @Post("episodes/:jobId/regen")
  @HttpCode(202)
  async regen(@Param("jobId") jobId: string, @Body() body: any) {
    const { sceneId, type, apiKeys } = body || {};
    if (!sceneId || !["image", "audio"].includes(type)) {
      throw new BadRequestException("Cần sceneId và type ('image' | 'audio').");
    }
    return this.regenShot.execute(jobId, Number(sceneId), type, apiKeys);
  }

  @Post("episodes/:jobId/render")
  @HttpCode(202)
  async render(@Param("jobId") jobId: string, @Body() body: any) {
    return this.renderEpisode.execute(jobId, body?.apiKeys);
  }
}
