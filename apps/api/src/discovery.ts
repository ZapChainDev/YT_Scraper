import { randomUUID } from "node:crypto";
import type {
  ScrapeJobActivityInsert,
  ScrapeJobActivityRow,
  ScrapeJobRow,
  SearchProgressRow,
} from "./database.types.js";
import type { SupabaseRepository } from "./repository.js";
import { YouTubeDataApi } from "./youtube.js";

const WORKER_HEARTBEAT_MS = 20_000;
const WORKER_STALE_AFTER_SECONDS = 90;

export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

type JobWithProgress = ScrapeJobRow & {
  search_progress: SearchProgressRow[];
  activity: ScrapeJobActivityRow[];
};

type DiscoveryActivity = Pick<
  ScrapeJobActivityInsert,
  "event_type" | "youtube_channel_id" | "channel_name" | "message" | "details"
>;

type EmailCollector = {
  collect(
    ownerId: string,
    channelId: string,
  ): Promise<{ warnings: string[] }>;
};

type DiscoveryRepository = Pick<
  SupabaseRepository,
  | "claimScrapeJob"
  | "createJob"
  | "failClaimedScrapeJob"
  | "finishScrapeBatch"
  | "getJob"
  | "getProgress"
  | "heartbeatScrapeJob"
  | "insertDiscoveredChannel"
  | "listJobs"
  | "listQueuedJobIds"
  | "pauseScrapeJob"
  | "recoverStaleScrapeJobs"
  | "resumeScrapeJob"
  | "stopScrapeJob"
>;

export class DiscoveryService {
  constructor(
    private readonly repository: DiscoveryRepository,
    private readonly youtube: YouTubeDataApi,
    private readonly ownerId: string,
    private readonly dispatchOnJobControl = true,
    private readonly emailCollector?: EmailCollector,
  ) {}

  async listJobs(): Promise<JobWithProgress[]> {
    return this.repository.listJobs(this.ownerId);
  }

  async startSearch(keyword: string): Promise<ScrapeJobRow> {
    const job = await this.repository.createJob(this.ownerId, keyword);
    if (this.dispatchOnJobControl) this.dispatch(job.id);
    return job;
  }

  async pause(jobId: string): Promise<ScrapeJobRow> {
    const job = await this.getJob(jobId);
    if (job.status === "paused" || job.status === "pause_requested") return job;
    if (job.status !== "queued" && job.status !== "running") {
      throw new ServiceError(`Cannot pause a ${job.status} search.`, 409);
    }

    const paused = await this.repository.pauseScrapeJob(this.ownerId, jobId);
    if (paused) return paused;
    const current = await this.getJob(jobId);
    if (current.status === "paused" || current.status === "pause_requested") {
      return current;
    }
    throw new ServiceError(`Cannot pause a ${current.status} search.`, 409);
  }

  async resume(jobId: string): Promise<ScrapeJobRow> {
    const job = await this.getJob(jobId);
    if (job.status === "running" || job.status === "pause_requested") return job;
    if (job.status === "queued") {
      if (this.dispatchOnJobControl) this.dispatch(jobId);
      return job;
    }
    if (!["paused", "failed"].includes(job.status)) {
      throw new ServiceError(`Cannot resume a ${job.status} search.`, 409);
    }

    const resumed = await this.repository.resumeScrapeJob(this.ownerId, jobId);
    if (resumed) {
      if (this.dispatchOnJobControl) this.dispatch(jobId);
      return resumed;
    }
    const current = await this.getJob(jobId);
    if (current.status === "queued" && this.dispatchOnJobControl) {
      this.dispatch(jobId);
    }
    if (current.status === "queued" || current.status === "running") return current;
    throw new ServiceError(`Cannot resume a ${current.status} search.`, 409);
  }

  async stop(jobId: string): Promise<ScrapeJobRow> {
    const job = await this.getJob(jobId);
    if (job.status === "completed" || job.status === "cancelled") return job;
    const stopped = await this.repository.stopScrapeJob(this.ownerId, jobId);
    if (stopped) return stopped;
    return this.getJob(jobId);
  }

  async recoverStaleJobs(): Promise<void> {
    await this.repository.recoverStaleScrapeJobs(
      this.ownerId,
      WORKER_STALE_AFTER_SECONDS,
    );
  }

  async dispatchQueuedJobs(): Promise<void> {
    const queuedJobIds = await this.repository.listQueuedJobIds(this.ownerId);
    for (const jobId of queuedJobIds) this.dispatch(jobId);
  }

  private async getJob(jobId: string): Promise<ScrapeJobRow> {
    const job = await this.repository.getJob(this.ownerId, jobId);
    if (!job) throw new ServiceError("Search job not found.", 404);
    return job;
  }

  private dispatch(jobId: string): void {
    void this.runWorker(jobId).catch((error: unknown) => {
      console.error(
        `Scrape worker for job ${jobId} stopped unexpectedly:`,
        error instanceof Error ? error.message : "unknown error",
      );
    });
  }

  private async runWorker(jobId: string): Promise<void> {
    const workerId = randomUUID();
    let leaseLost = false;
    let heartbeatInFlight = false;
    let currentChannel: {
      youtube_channel_id: string;
      channel_name: string;
    } | null = null;
    const heartbeat = async () => {
      if (heartbeatInFlight || leaseLost) return;
      heartbeatInFlight = true;
      try {
        const stillOwner = await this.repository.heartbeatScrapeJob(
          this.ownerId,
          jobId,
          workerId,
        );
        if (!stillOwner) leaseLost = true;
      } catch (error) {
        leaseLost = true;
        console.error(
          `Heartbeat failed for scrape job ${jobId}:`,
          error instanceof Error ? error.message : "database error",
        );
      } finally {
        heartbeatInFlight = false;
      }
    };

    const claimed = await this.repository.claimScrapeJob(
      this.ownerId,
      jobId,
      workerId,
      WORKER_STALE_AFTER_SECONDS,
    );
    if (!claimed) return;

    const heartbeatTimer = setInterval(
      () => void heartbeat(),
      WORKER_HEARTBEAT_MS,
    );
    try {
      while (!leaseLost) {
        const job = await this.repository.getJob(this.ownerId, jobId);
        if (!job || job.worker_id !== workerId || job.status === "cancelled") {
          return;
        }
        if (job.status === "pause_requested") {
          await this.repository.pauseScrapeJob(this.ownerId, jobId, workerId);
          return;
        }
        if (job.status !== "running") return;

        const searchTerm = job.search_terms[0];
        if (!searchTerm) throw new Error("Search job has no keyword.");
        const checkpoint = await this.repository.getProgress(jobId, searchTerm);
        if (!checkpoint) throw new Error("Search checkpoint is missing.");

        const result = await this.youtube.searchChannels(
          searchTerm,
          checkpoint.next_page_token,
        );
        if (leaseLost) return;

        let discoveredCount = 0;
        const activity: DiscoveryActivity[] = [];
        for (const channel of result.channels) {
          if (leaseLost) return;
          currentChannel = {
            youtube_channel_id: channel.youtube_channel_id,
            channel_name: channel.channel_name,
          };
          const insertedChannelId = await this.repository.insertDiscoveredChannel({
            ...channel,
            owner_id: this.ownerId,
          });
          const inserted = insertedChannelId !== null;
          if (inserted) discoveredCount += 1;
          activity.push({
            event_type: inserted ? "discovered" : "skipped",
            youtube_channel_id: channel.youtube_channel_id,
            channel_name: channel.channel_name,
            message: inserted
              ? `Discovered ${channel.channel_name}.`
              : `Skipped duplicate channel ${channel.channel_name}.`,
            details: { reason: inserted ? "new_channel" : "duplicate_channel" },
          });

          if (insertedChannelId && this.emailCollector) {
            try {
              const { warnings } = await this.emailCollector.collect(
                this.ownerId,
                insertedChannelId,
              );
              for (const warning of warnings) {
                console.warn(
                  `Email collection warning for ${channel.channel_name}: ${warning}`,
                );
              }
            } catch (error) {
              const message =
                error instanceof Error
                  ? error.message
                  : "unknown email collection error";
              activity.push({
                event_type: "failed",
                youtube_channel_id: channel.youtube_channel_id,
                channel_name: channel.channel_name,
                message: `Email collection failed for ${channel.channel_name}: ${message}`,
                details: { reason: "email_collection_failed" },
              });
              console.error(
                `Email collection failed for ${channel.channel_name}: ${message}`,
              );
            }
          }
        }

        const updated = await this.repository.finishScrapeBatch({
          ownerId: this.ownerId,
          jobId,
          workerId,
          progressId: checkpoint.id,
          nextPageToken: result.nextPageToken,
          processedCount: result.channels.length,
          discoveredCount,
          activity,
        });
        if (!updated || updated.worker_id !== workerId || updated.status !== "running") {
          return;
        }
        currentChannel = null;
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The discovery batch failed.";
      try {
        const failed = await this.repository.failClaimedScrapeJob({
          ownerId: this.ownerId,
          jobId,
          workerId,
          message,
          channelName: currentChannel?.channel_name ?? null,
          youtubeChannelId: currentChannel?.youtube_channel_id ?? null,
        });
        if (!failed) {
          console.error(`Scrape job ${jobId} lost its worker lease before failure was saved.`);
        }
      } catch (saveError) {
        console.error(
          `Could not persist failure for scrape job ${jobId}:`,
          saveError instanceof Error ? saveError.message : "database error",
        );
      }
      console.error(`Scrape job ${jobId} failed: ${message}`);
    } finally {
      clearInterval(heartbeatTimer);
    }
  }
}
