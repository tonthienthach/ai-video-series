import { EpisodeJobEntity } from "../entities/episode-job.entity";

export const JOB_REPOSITORY_PORT = Symbol("JOB_REPOSITORY_PORT");

export interface JobRepositoryPort {
  listJobs(): Promise<EpisodeJobEntity[]>;
  getJob(jobId: string): Promise<EpisodeJobEntity | null>;
  upsertJob(job: Partial<EpisodeJobEntity> & { id: string }): Promise<EpisodeJobEntity>;
}
