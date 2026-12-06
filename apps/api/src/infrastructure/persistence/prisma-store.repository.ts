import { Injectable } from "@nestjs/common";
import {
  ScriptRepositoryPort,
  SaveScriptInput,
} from "../../domain/ports/script-repository.port";
import { JobRepositoryPort } from "../../domain/ports/job-repository.port";
import { ScriptEntity, ScriptVersion } from "../../domain/entities/script.entity";
import { EpisodeJobEntity, JobStatus } from "../../domain/entities/episode-job.entity";
import { PrismaService } from "./prisma.service";

@Injectable()
export class PrismaStoreRepository
  implements ScriptRepositoryPort, JobRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  private toScriptEntity(row: any): ScriptEntity {
    return {
      id: row.id,
      seriesName: row.seriesName,
      title: row.title,
      latestVersionId: row.latestVersionId,
      versions: (row.versions || []).map((v: any) => ({
        versionId: v.versionId,
        versionNumber: v.versionNumber,
        content: v.content,
        score: v.score ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toJobEntity(row: any): EpisodeJobEntity {
    return {
      id: row.id,
      seriesName: row.seriesName,
      episodeName: row.episodeName,
      scriptId: row.scriptId,
      scriptVersionId: row.scriptVersionId,
      styleGuide: (row.styleGuide as Record<string, any>) || {},
      characters: (row.characters as Record<string, any>) || {},
      bgmPath: row.bgmPath ?? null,
      humanReview: row.humanReview,
      autoAdaptStorytelling: row.autoAdaptStorytelling,
      status: row.status as JobStatus,
      stage: row.stage,
      progress: row.progress,
      logs: Array.isArray(row.logs) ? (row.logs as string[]) : [],
      outputs: (row.outputs as any) ?? null,
      error: row.error ?? undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listScripts(): Promise<ScriptEntity[]> {
    const rows = await this.prisma.script.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
      },
    });
    return rows.map((r) => this.toScriptEntity(r));
  }

  async saveScriptVersion(
    input: SaveScriptInput
  ): Promise<{ script: ScriptEntity; version: ScriptVersion }> {
    let scriptRow = input.id
      ? await this.prisma.script.findUnique({
          where: { id: input.id },
          include: { versions: true },
        })
      : null;

    if (!scriptRow) {
      scriptRow = await this.prisma.script.create({
        data: {
          seriesName: input.seriesName || "custom-series",
          title: input.title || "Tập mới",
        },
        include: { versions: true },
      });
    } else {
      scriptRow = await this.prisma.script.update({
        where: { id: scriptRow.id },
        data: {
          seriesName: input.seriesName || scriptRow.seriesName,
          title: input.title || scriptRow.title,
        },
        include: { versions: true },
      });
    }

    const versionNumber = scriptRow.versions.length + 1;
    const versionRow = await this.prisma.scriptVersion.create({
      data: {
        scriptId: scriptRow.id,
        versionNumber,
        content: input.content,
        score: (input.score as any) ?? undefined,
      },
    });

    const updated = await this.prisma.script.update({
      where: { id: scriptRow.id },
      data: { latestVersionId: versionRow.versionId },
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
      },
    });

    const entity = this.toScriptEntity(updated);
    return {
      script: entity,
      version: entity.versions[0],
    };
  }

  async listJobs(): Promise<EpisodeJobEntity[]> {
    const rows = await this.prisma.episodeJob.findMany({
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((r) => this.toJobEntity(r));
  }

  async getJob(jobId: string): Promise<EpisodeJobEntity | null> {
    const row = await this.prisma.episodeJob.findUnique({
      where: { id: jobId },
    });
    return row ? this.toJobEntity(row) : null;
  }

  async upsertJob(
    jobData: Partial<EpisodeJobEntity> & { id: string }
  ): Promise<EpisodeJobEntity> {
    const existing = await this.prisma.episodeJob.findUnique({
      where: { id: jobData.id },
    });

    if (!existing) {
      const created = await this.prisma.episodeJob.create({
        data: {
          id: jobData.id,
          seriesName: jobData.seriesName || "default",
          episodeName: jobData.episodeName || "tap_01",
          scriptId: jobData.scriptId || "",
          scriptVersionId: jobData.scriptVersionId || "",
          styleGuide: (jobData.styleGuide as any) || {},
          characters: (jobData.characters as any) || {},
          bgmPath: jobData.bgmPath ?? null,
          humanReview: Boolean(jobData.humanReview),
          autoAdaptStorytelling: jobData.autoAdaptStorytelling !== false,
          status: jobData.status || "queued",
          stage: jobData.stage || "queued",
          progress: jobData.progress ?? 0,
          logs: (jobData.logs as any) || [],
          outputs: (jobData.outputs as any) ?? undefined,
          error: jobData.error ?? null,
        },
      });
      return this.toJobEntity(created);
    }

    const updated = await this.prisma.episodeJob.update({
      where: { id: jobData.id },
      data: {
        ...(jobData.status !== undefined ? { status: jobData.status } : {}),
        ...(jobData.stage !== undefined ? { stage: jobData.stage } : {}),
        ...(jobData.progress !== undefined ? { progress: jobData.progress } : {}),
        ...(jobData.logs !== undefined ? { logs: jobData.logs as any } : {}),
        ...(jobData.outputs !== undefined
          ? { outputs: jobData.outputs as any }
          : {}),
        ...(jobData.error !== undefined ? { error: jobData.error } : {}),
      },
    });
    return this.toJobEntity(updated);
  }
}
