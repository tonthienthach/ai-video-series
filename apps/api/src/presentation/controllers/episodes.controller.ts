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
import { sanitizeApiKeys } from "../../common/sanitize-input";
import { isUuid } from "../../common/safe-paths";
import {
  JOB_REPOSITORY_PORT,
  JobRepositoryPort,
} from "../../domain/ports/job-repository.port";
import { JobQueueService } from "../../infrastructure/queue/job-queue.service";
import { RunEpisodeUseCase } from "../../application/use-cases/run-episode.use-case";
import { RegenShotUseCase } from "../../application/use-cases/regen-shot.use-case";
import { RenderEpisodeUseCase } from "../../application/use-cases/render-episode.use-case";

const TERMINAL_STATUSES = new Set([
  "completed",
  "failed",
  "awaiting_human_review",
]);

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

  /** Không để lộ đường dẫn tuyệt đối trên server ra client. */
  private toPublicJob(job: any) {
    if (!job) return job;
    const { bgmPath, ...rest } = job;
    return { ...rest, hasBgm: Boolean(bgmPath) };
  }

  @Get("jobs")
  async listJobs() {
    const jobs = await this.jobRepo.listJobs();
    return { jobs: jobs.slice(0, 100).map((j) => this.toPublicJob(j)) };
  }

  @Get("jobs/:id")
  async getJob(@Param("id") id: string) {
    if (!isUuid(id)) throw new BadRequestException("jobId không hợp lệ.");
    const job = await this.jobRepo.getJob(id);
    if (!job) throw new NotFoundException("Không tìm thấy job.");
    return { job: this.toPublicJob(job) };
  }

  /**
   * SSE: gửi ngay snapshot trạng thái hiện tại (không mất sự kiện phát trước khi
   * client kết nối), ping 15s để proxy không cắt kết nối, đóng stream khi job xong.
   */
  @Sse("jobs/:id/events")
  events(@Param("id") id: string): Observable<MessageEvent> {
    if (!isUuid(id)) throw new BadRequestException("jobId không hợp lệ.");
    return new Observable<MessageEvent>((subscriber) => {
      const live = this.queue.getStream(id).subscribe({
        next: (ev) => subscriber.next(ev),
        complete: () => subscriber.complete(),
      });
      const heartbeat = setInterval(
        () =>
          subscriber.next({ data: { type: "ping", jobId: id } } as MessageEvent),
        15_000
      );

      (async () => {
        const job = await this.jobRepo.getJob(id);
        if (!job) {
          subscriber.error(new NotFoundException("Không tìm thấy job."));
          return;
        }
        const publicJob = this.toPublicJob(job);
        if (TERMINAL_STATUSES.has(job.status)) {
          subscriber.next({
            data: {
              type: job.status === "failed" ? "error" : "done",
              jobId: id,
              job: publicJob,
              error: job.error ?? undefined,
            },
          } as MessageEvent);
          subscriber.complete();
        } else {
          subscriber.next({
            data: { type: "snapshot", jobId: id, job: publicJob },
          } as MessageEvent);
        }
      })().catch((err) => subscriber.error(err));

      return () => {
        clearInterval(heartbeat);
        live.unsubscribe();
      };
    });
  }

  @Post("episodes/run")
  @HttpCode(202)
  @UseInterceptors(
    FileInterceptor("bgmFile", {
      limits: { fileSize: 20 * 1024 * 1024, files: 1 },
    })
  )
  async run(@Body() body: any, @UploadedFile() bgmFile?: any) {
    let payload: any;
    try {
      payload =
        typeof body?.payload === "string" ? JSON.parse(body.payload) : body || {};
    } catch {
      throw new BadRequestException("payload không phải JSON hợp lệ.");
    }

    if (typeof payload?.scriptContent !== "string" || !payload.scriptContent.trim()) {
      throw new BadRequestException("Thiếu nội dung kịch bản.");
    }
    if (payload.scriptContent.length > 300_000) {
      throw new BadRequestException("Kịch bản quá dài (tối đa 300.000 ký tự).");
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
      apiKeys: sanitizeApiKeys(payload.apiKeys),
      bgmFile: bgmFile
        ? { originalname: bgmFile.originalname, buffer: bgmFile.buffer }
        : undefined,
    });

    return { job };
  }

  @Post("episodes/:jobId/regen")
  @HttpCode(202)
  async regen(@Param("jobId") jobId: string, @Body() body: any) {
    if (!isUuid(jobId)) throw new BadRequestException("jobId không hợp lệ.");
    const { sceneId, type, apiKeys } = body || {};
    const sceneNum = Number(sceneId);
    if (!Number.isInteger(sceneNum) || sceneNum < 1 || !["image", "audio"].includes(type)) {
      throw new BadRequestException("Cần sceneId (số nguyên) và type ('image' | 'audio').");
    }
    return this.regenShot.execute(jobId, sceneNum, type, sanitizeApiKeys(apiKeys));
  }

  @Post("episodes/:jobId/render")
  @HttpCode(202)
  async render(@Param("jobId") jobId: string, @Body() body: any) {
    if (!isUuid(jobId)) throw new BadRequestException("jobId không hợp lệ.");
    return this.renderEpisode.execute(jobId, sanitizeApiKeys(body?.apiKeys));
  }
}
