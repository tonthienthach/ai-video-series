import { Injectable } from "@nestjs/common";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  ScriptRepositoryPort,
  SaveScriptInput,
} from "../../domain/ports/script-repository.port";
import { JobRepositoryPort } from "../../domain/ports/job-repository.port";
import { ScriptEntity, ScriptVersion } from "../../domain/entities/script.entity";
import { EpisodeJobEntity } from "../../domain/entities/episode-job.entity";

interface StoreData {
  schema_version: number;
  scripts: ScriptEntity[];
  jobs: EpisodeJobEntity[];
}

const DEFAULT_STORE: StoreData = {
  schema_version: 1,
  scripts: [],
  jobs: [],
};

@Injectable()
export class JsonStoreRepository
  implements ScriptRepositoryPort, JobRepositoryPort
{
  private readonly dataDir = path.resolve(process.cwd(), "data");
  private readonly storePath = path.join(this.dataDir, "store.json");

  // Mọi thao tác đọc-sửa-ghi chạy tuần tự để không ghi đè lẫn nhau.
  private lock: Promise<unknown> = Promise.resolve();

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  private async ensureStore(): Promise<StoreData> {
    await fs.mkdir(this.dataDir, { recursive: true });
    let raw: string;
    try {
      raw = await fs.readFile(this.storePath, "utf-8");
    } catch (err: any) {
      if (err?.code === "ENOENT") {
        const fresh = structuredClone(DEFAULT_STORE);
        await this.saveStore(fresh);
        return fresh;
      }
      throw err;
    }
    try {
      return JSON.parse(raw) as StoreData;
    } catch {
      // Không bao giờ tự reset: giữ file hỏng để có thể khôi phục thủ công.
      const backup = `${this.storePath}.corrupt-${Date.now()}`;
      await fs.copyFile(this.storePath, backup).catch(() => {});
      throw new Error(
        `store.json bị hỏng (đã sao lưu tại ${backup}). Hãy kiểm tra thủ công.`
      );
    }
  }

  /** Ghi atomic: ghi file tạm rồi rename, không bao giờ để lại file ghi dở. */
  private async saveStore(store: StoreData): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(store, null, 2), "utf-8");
    await fs.rename(tmp, this.storePath);
  }

  listScripts(): Promise<ScriptEntity[]> {
    return this.withLock(async () => (await this.ensureStore()).scripts);
  }

  saveScriptVersion(
    input: SaveScriptInput
  ): Promise<{ script: ScriptEntity; version: ScriptVersion }> {
    return this.withLock(() => this.saveScriptVersionUnsafe(input));
  }

  private async saveScriptVersionUnsafe(
    input: SaveScriptInput
  ): Promise<{ script: ScriptEntity; version: ScriptVersion }> {
    const store = await this.ensureStore();
    const now = new Date().toISOString();

    let script = input.id
      ? store.scripts.find((s) => s.id === input.id)
      : undefined;

    if (!script) {
      script = {
        id: crypto.randomUUID(),
        seriesName: input.seriesName || "custom-series",
        title: input.title || "Tập mới",
        latestVersionId: "",
        versions: [],
        createdAt: now,
        updatedAt: now,
      };
      store.scripts.unshift(script);
    } else {
      script.seriesName = input.seriesName || script.seriesName;
      script.title = input.title || script.title;
      script.updatedAt = now;
    }

    const version: ScriptVersion = {
      versionId: crypto.randomUUID(),
      versionNumber: script.versions.length + 1,
      content: input.content,
      score: input.score ?? null,
      createdAt: now,
    };

    script.versions.unshift(version);
    script.latestVersionId = version.versionId;

    await this.saveStore(store);
    return { script, version };
  }

  listJobs(): Promise<EpisodeJobEntity[]> {
    return this.withLock(async () => (await this.ensureStore()).jobs);
  }

  getJob(jobId: string): Promise<EpisodeJobEntity | null> {
    return this.withLock(
      async () =>
        (await this.ensureStore()).jobs.find((j) => j.id === jobId) || null
    );
  }

  upsertJob(
    jobData: Partial<EpisodeJobEntity> & { id: string }
  ): Promise<EpisodeJobEntity> {
    return this.withLock(() => this.upsertJobUnsafe(jobData));
  }

  private async upsertJobUnsafe(
    jobData: Partial<EpisodeJobEntity> & { id: string }
  ): Promise<EpisodeJobEntity> {
    const store = await this.ensureStore();
    const idx = store.jobs.findIndex((j) => j.id === jobData.id);
    const now = new Date().toISOString();

    if (idx === -1) {
      const record: EpisodeJobEntity = {
        seriesName: "default",
        episodeName: "tap_01",
        scriptId: "",
        scriptVersionId: "",
        styleGuide: {},
        characters: {},
        bgmPath: null,
        humanReview: false,
        autoAdaptStorytelling: true,
        status: "queued",
        stage: "queued",
        progress: 0,
        logs: [],
        outputs: null,
        ...jobData,
        createdAt: now,
        updatedAt: now,
      };
      store.jobs.unshift(record);
      await this.saveStore(store);
      return record;
    }

    store.jobs[idx] = { ...store.jobs[idx], ...jobData, updatedAt: now };
    await this.saveStore(store);
    return store.jobs[idx];
  }
}
