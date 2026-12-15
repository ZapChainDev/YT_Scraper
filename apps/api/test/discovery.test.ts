import assert from "node:assert/strict";
import { test } from "node:test";
import { DiscoveryService } from "../src/discovery.js";
import type {
  ChannelInsert,
  ScrapeJobActivityInsert,
  ScrapeJobRow,
  SearchProgressRow,
} from "../src/database.types.js";

const ownerId = "8c53066a-91af-49c5-bcbc-9f9200301a90";

function waitFor(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (predicate()) {
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        reject(new Error("Timed out waiting for discovery state."));
      } else {
        setTimeout(check, 10);
      }
    };
    check();
  });
}

function createFakeRepository() {
  const jobs = new Map<string, ScrapeJobRow>();
  const progress = new Map<string, SearchProgressRow>();
  const channels = new Set<string>();
  const activity: ScrapeJobActivityInsert[] = [];
  let nextId = 0;
  let failOnChannelId: string | null = null;

  const repository = {
    jobs,
    progress,
    channels,
    activity,
    setFailOnChannelId: (channelId: string | null) => {
      failOnChannelId = channelId;
    },
    listJobs: async () => [],
    createJob: async (createdOwnerId: string, searchTerm: string) => {
      const now = new Date().toISOString();
      const job: ScrapeJobRow = {
        id: `job-${++nextId}`,
        owner_id: createdOwnerId,
        search_terms: [searchTerm],
        status: "queued",
        worker_id: null,
        started_at: null,
        paused_at: null,
        completed_at: null,
        last_heartbeat_at: null,
        channels_discovered: 0,
        channels_processed: 0,
        error_message: null,
        created_at: now,
        updated_at: now,
      };
      jobs.set(job.id, job);
      const checkpoint: SearchProgressRow = {
        id: `progress-${nextId}`,
        job_id: job.id,
        search_term: searchTerm,
        page_token: null,
        next_page_token: null,
        pages_processed: 0,
        items_processed: 0,
        status: "pending",
        last_checkpoint_at: null,
        created_at: now,
        updated_at: now,
      };
      progress.set(job.id, checkpoint);
      activity.push({
        owner_id: createdOwnerId,
        job_id: job.id,
        event_type: "job_started",
        youtube_channel_id: null,
        channel_name: null,
        message: `Started search: ${searchTerm}`,
        details: { search_term: searchTerm },
      });
      return job;
    },
    getJob: async (_owner: string, id: string) => jobs.get(id) ?? null,
    getProgress: async (id: string, term: string) => {
      const checkpoint = progress.get(id);
      return checkpoint?.search_term === term ? checkpoint : null;
    },
    listQueuedJobIds: async () =>
      [...jobs.values()]
        .filter((job) => job.status === "queued")
        .map((job) => job.id),
    claimScrapeJob: async (
      _owner: string,
      id: string,
      workerId: string,
      _staleSeconds: number,
    ) => {
      const job = jobs.get(id);
      if (!job || job.status !== "queued") return null;
      const claimed = {
        ...job,
        status: "running" as const,
        worker_id: workerId,
        started_at: job.started_at ?? new Date().toISOString(),
        last_heartbeat_at: new Date().toISOString(),
      };
      jobs.set(id, claimed);
      return claimed;
    },
    heartbeatScrapeJob: async (_owner: string, id: string, workerId: string) => {
      const job = jobs.get(id);
      if (!job || job.worker_id !== workerId || !["running", "pause_requested"].includes(job.status)) {
        return false;
      }
      jobs.set(id, { ...job, last_heartbeat_at: new Date().toISOString() });
      return true;
    },
    insertDiscoveredChannel: async (
      channel: Omit<ChannelInsert, "owner_id"> & { owner_id: string },
    ) => {
      if (failOnChannelId === channel.youtube_channel_id) {
        failOnChannelId = null;
        throw new Error("Simulated interrupted batch.");
      }
      if (channels.has(channel.youtube_channel_id)) return null;
      channels.add(channel.youtube_channel_id);
      return channel.youtube_channel_id;
    },
    finishScrapeBatch: async (input: {
      ownerId: string;
      jobId: string;
      workerId: string;
      progressId: string;
      nextPageToken: string | null;
      processedCount: number;
      discoveredCount: number;
      activity: Array<
        Pick<
          ScrapeJobActivityInsert,
          "event_type" | "youtube_channel_id" | "channel_name" | "message" | "details"
        >
      >;
    }) => {
      const job = jobs.get(input.jobId);
      const checkpoint = progress.get(input.jobId);
      if (
        !job ||
        !checkpoint ||
        checkpoint.id !== input.progressId ||
        job.worker_id !== input.workerId ||
        !["running", "pause_requested"].includes(job.status)
      ) {
        return null;
      }

      const status =
        job.status === "pause_requested"
          ? "paused"
          : input.nextPageToken === null
            ? "completed"
            : "running";
      const now = new Date().toISOString();
      progress.set(input.jobId, {
        ...checkpoint,
        page_token: checkpoint.next_page_token,
        next_page_token: input.nextPageToken,
        pages_processed: checkpoint.pages_processed + 1,
        items_processed: checkpoint.items_processed + input.processedCount,
        status,
        last_checkpoint_at: now,
      });
      const updated = {
        ...job,
        status,
        worker_id: status === "running" ? input.workerId : null,
        channels_discovered: job.channels_discovered + input.discoveredCount,
        channels_processed: job.channels_processed + input.processedCount,
        last_heartbeat_at: now,
      };
      jobs.set(input.jobId, updated);
      activity.push(
        ...input.activity.map((item) => ({
          owner_id: input.ownerId,
          job_id: input.jobId,
          ...item,
        })),
        {
          owner_id: input.ownerId,
          job_id: input.jobId,
          event_type: "batch_completed" as const,
          youtube_channel_id: null,
          channel_name: null,
          message: `Processed ${input.processedCount} channels.`,
          details: {
            processed: input.processedCount,
            discovered: input.discoveredCount,
            skipped: input.processedCount - input.discoveredCount,
            failed: 0,
          },
        },
      );
      if (status === "paused") {
        activity.push({
          owner_id: input.ownerId,
          job_id: input.jobId,
          event_type: "job_paused",
          youtube_channel_id: null,
          channel_name: null,
          message: "Search paused after checkpoint.",
          details: {},
        });
      }
      return updated;
    },
    failClaimedScrapeJob: async (input: {
      ownerId: string;
      jobId: string;
      workerId: string;
      message: string;
      channelName: string | null;
      youtubeChannelId: string | null;
    }) => {
      const job = jobs.get(input.jobId);
      const checkpoint = progress.get(input.jobId);
      if (!job || job.worker_id !== input.workerId) return null;
      const failed = {
        ...job,
        status: "failed" as const,
        worker_id: null,
        error_message: input.message,
      };
      jobs.set(input.jobId, failed);
      if (checkpoint) progress.set(input.jobId, { ...checkpoint, status: "failed" });
      activity.push({
        owner_id: input.ownerId,
        job_id: input.jobId,
        event_type: "failed",
        youtube_channel_id: input.youtubeChannelId,
        channel_name: input.channelName,
        message: input.message,
        details: {},
      });
      return failed;
    },
    resumeScrapeJob: async (_owner: string, id: string) => {
      const job = jobs.get(id);
      const checkpoint = progress.get(id);
      if (!job || !checkpoint || !["paused", "failed"].includes(job.status)) return null;
      const resumed = {
        ...job,
        status: "queued" as const,
        worker_id: null,
        error_message: null,
      };
      jobs.set(id, resumed);
      progress.set(id, { ...checkpoint, status: "pending" });
      return resumed;
    },
    pauseScrapeJob: async (_owner: string, id: string, workerId: string | null = null) => {
      const job = jobs.get(id);
      const checkpoint = progress.get(id);
      if (!job) return null;
      if (workerId) {
        if (job.worker_id !== workerId || job.status !== "pause_requested") return null;
        const paused = { ...job, status: "paused" as const, worker_id: null };
        jobs.set(id, paused);
        if (checkpoint) progress.set(id, { ...checkpoint, status: "paused" });
        return paused;
      }
      if (job.status !== "queued" && job.status !== "running") return null;
      const paused = {
        ...job,
        status: job.status === "running" ? "pause_requested" as const : "paused" as const,
      };
      jobs.set(id, paused);
      if (checkpoint && paused.status === "paused") {
        progress.set(id, { ...checkpoint, status: "paused" });
      }
      return paused;
    },
    stopScrapeJob: async (_owner: string, id: string) => {
      const job = jobs.get(id);
      if (!job || job.status === "completed" || job.status === "cancelled") return null;
      const stopped = { ...job, status: "cancelled" as const, worker_id: null };
      jobs.set(id, stopped);
      return stopped;
    },
    recoverStaleScrapeJobs: async (_owner: string, staleAfterSeconds: number) => {
      const recovered: ScrapeJobRow[] = [];
      for (const [id, job] of jobs) {
        if (job.status !== "running" && job.status !== "pause_requested") continue;
        const heartbeat = job.last_heartbeat_at
          ? Date.parse(job.last_heartbeat_at)
          : 0;
        if (heartbeat > Date.now() - staleAfterSeconds * 1000) continue;
        const paused = {
          ...job,
          status: "paused" as const,
          worker_id: null,
          error_message: "Worker heartbeat expired.",
        };
        jobs.set(id, paused);
        const checkpoint = progress.get(id);
        if (checkpoint) progress.set(id, { ...checkpoint, status: "paused" });
        activity.push({
          owner_id: job.owner_id,
          job_id: id,
          event_type: "worker_stale",
          youtube_channel_id: null,
          channel_name: null,
          message: "Worker heartbeat expired.",
          details: {},
        });
        recovered.push(paused);
      }
      return recovered;
    },
  };
  return repository;
}

const channels: Array<Omit<ChannelInsert, "owner_id">> = [
  {
    youtube_channel_id: "UCabcdefghijklmnopqrstuv",
    channel_name: "Owner Operator Channel",
    channel_url: "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
    description: null,
    subscriber_count: 100,
    view_count: 1000,
    video_count: 12,
    country_code: "US",
    location_status: "US",
  },
  {
    youtube_channel_id: "UCzyxwvutsrqponmlkjihgfe",
    channel_name: "Road Life Channel",
    channel_url: "https://www.youtube.com/channel/UCzyxwvutsrqponmlkjihgfe",
    description: null,
    subscriber_count: 200,
    view_count: 2000,
    video_count: 24,
    country_code: null,
    location_status: "unknown",
  },
];

test("queues jobs without dispatching when the local worker is offline", async () => {
  const repository = createFakeRepository();
  let youtubeCalls = 0;
  const youtube = {
    searchChannels: async () => {
      youtubeCalls += 1;
      return { channels: [], nextPageToken: null };
    },
  };
  const apiService = new DiscoveryService(repository, youtube, ownerId, false);

  const job = await apiService.startSearch("Owner Operator");
  assert.equal(job.status, "queued");
  assert.equal(youtubeCalls, 0);

  await apiService.dispatchQueuedJobs();
  await waitFor(() => repository.jobs.get(job.id)?.status === "completed");
  assert.equal(youtubeCalls, 1);
});

test("automatically checkpoints pages and prevents duplicates across campaigns", async () => {
  const repository = createFakeRepository();
  const youtube = {
    searchChannels: async (_term: string, pageToken: string | null) =>
      pageToken === null
        ? { channels: [channels[0]], nextPageToken: "page-two" }
        : { channels: [channels[0], channels[1]], nextPageToken: null },
  };
  const service = new DiscoveryService(repository, youtube, ownerId);

  const firstJob = await service.startSearch("Owner Operator");
  await waitFor(() => repository.jobs.get(firstJob.id)?.status === "completed");
  const firstProgress = repository.progress.get(firstJob.id);
  assert.equal(firstProgress?.pages_processed, 2);
  assert.equal(firstProgress?.items_processed, 3);
  assert.equal(repository.jobs.get(firstJob.id)?.channels_discovered, 2);
  assert.equal(repository.jobs.get(firstJob.id)?.channels_processed, 3);

  const secondJob = await service.startSearch("Truck Driver Vlog");
  await waitFor(() => repository.jobs.get(secondJob.id)?.status === "completed");
  assert.equal(repository.channels.size, 2);
  assert.equal(repository.jobs.get(secondJob.id)?.channels_discovered, 0);
  assert.equal(repository.activity.some((event) => event.event_type === "skipped"), true);
});

test("collects emails for new channels and records collection failures without stopping discovery", async () => {
  const repository = createFakeRepository();
  const collectedChannelIds: string[] = [];
  const youtube = {
    searchChannels: async () => ({ channels, nextPageToken: null }),
  };
  const emailCollector = {
    collect: async (_requestedOwnerId: string, channelId: string) => {
      collectedChannelIds.push(channelId);
      if (channelId === channels[1].youtube_channel_id) {
        throw new Error("Email source unavailable.");
      }
      return { warnings: [] };
    },
  };
  const service = new DiscoveryService(
    repository,
    youtube,
    ownerId,
    true,
    emailCollector,
  );

  const firstJob = await service.startSearch("Owner Operator");
  await waitFor(() => repository.jobs.get(firstJob.id)?.status === "completed");
  assert.deepEqual(
    collectedChannelIds,
    channels.map((channel) => channel.youtube_channel_id),
  );
  assert.equal(
    repository.activity.some(
      (event) =>
        event.event_type === "failed" &&
        event.message.includes("Email collection failed for Road Life Channel"),
    ),
    true,
  );

  const secondJob = await service.startSearch("Truck Driver Vlog");
  await waitFor(() => repository.jobs.get(secondJob.id)?.status === "completed");
  assert.equal(collectedChannelIds.length, channels.length);
});

test("pauses at a committed checkpoint and resumes after a new service instance", async () => {
  const repository = createFakeRepository();
  let signalFirstPage: (() => void) | undefined;
  let resolveFirstPage:
    | ((value: {
        channels: Array<Omit<ChannelInsert, "owner_id">>;
        nextPageToken: string | null;
      }) => void)
    | undefined;
  const firstPageEntered = new Promise<void>((resolve) => {
    signalFirstPage = resolve;
  });
  const firstPage = new Promise<{
    channels: Array<Omit<ChannelInsert, "owner_id">>;
    nextPageToken: string | null;
  }>((resolve) => {
    resolveFirstPage = resolve;
  });
  let calls = 0;
  const youtube = {
    searchChannels: async (_term: string, pageToken: string | null) => {
      calls += 1;
      if (pageToken === null) {
        signalFirstPage?.();
        return firstPage;
      }
      return { channels: [channels[1]], nextPageToken: null };
    },
  };

  const service = new DiscoveryService(repository, youtube, ownerId);
  const job = await service.startSearch("Owner Operator");
  await firstPageEntered;
  await service.pause(job.id);
  resolveFirstPage?.({ channels: [channels[0]], nextPageToken: "page-two" });
  await waitFor(() => repository.jobs.get(job.id)?.status === "paused");
  assert.equal(repository.progress.get(job.id)?.next_page_token, "page-two");
  assert.equal(repository.progress.get(job.id)?.pages_processed, 1);

  const restartedService = new DiscoveryService(repository, youtube, ownerId);
  await restartedService.resume(job.id);
  await waitFor(() => repository.jobs.get(job.id)?.status === "completed");
  assert.equal(calls, 2);
  assert.equal(repository.progress.get(job.id)?.pages_processed, 2);
  assert.equal(repository.jobs.get(job.id)?.channels_discovered, 2);
});

test("replays an interrupted uncheckpointed batch without duplicating channels", async () => {
  const repository = createFakeRepository();
  repository.setFailOnChannelId(channels[1].youtube_channel_id);
  let calls = 0;
  const youtube = {
    searchChannels: async () => {
      calls += 1;
      return { channels, nextPageToken: null };
    },
  };
  const service = new DiscoveryService(repository, youtube, ownerId);
  const job = await service.startSearch("CDL Truck Driver");

  await waitFor(() => repository.jobs.get(job.id)?.status === "failed");
  assert.equal(repository.progress.get(job.id)?.pages_processed, 0);
  assert.equal(repository.channels.has(channels[0].youtube_channel_id), true);
  assert.equal(repository.channels.has(channels[1].youtube_channel_id), false);
  assert.equal(
    repository.activity.some(
      (event) =>
        event.event_type === "failed" &&
        event.youtube_channel_id === channels[1].youtube_channel_id,
    ),
    true,
  );

  await service.resume(job.id);
  await waitFor(() => repository.jobs.get(job.id)?.status === "completed");
  assert.equal(calls, 2);
  assert.equal(repository.channels.size, 2);
  assert.equal(repository.progress.get(job.id)?.items_processed, 2);
  assert.equal(repository.jobs.get(job.id)?.channels_discovered, 1);
});

test("recovers a stale worker and resumes from its saved checkpoint", async () => {
  const repository = createFakeRepository();
  const job = await repository.createJob(ownerId, "Hotshot Trucking");
  const activeJob = await repository.createJob(ownerId, "Active worker");
  const progress = repository.progress.get(job.id);
  const activeProgress = repository.progress.get(activeJob.id);
  assert.ok(progress);
  assert.ok(activeProgress);
  repository.jobs.set(job.id, {
    ...job,
    status: "running",
    worker_id: "worker-from-before-restart",
    last_heartbeat_at: new Date(Date.now() - 120_000).toISOString(),
  });
  repository.progress.set(job.id, {
    ...progress,
    status: "running",
    next_page_token: "saved-page",
  });
  repository.jobs.set(activeJob.id, {
    ...activeJob,
    status: "running",
    worker_id: "healthy-worker",
    last_heartbeat_at: new Date().toISOString(),
  });
  repository.progress.set(activeJob.id, {
    ...activeProgress,
    status: "running",
  });
  const youtube = {
    searchChannels: async (_term: string, pageToken: string | null) => {
      assert.equal(pageToken, "saved-page");
      return { channels: [channels[0]], nextPageToken: null };
    },
  };
  const restartedService = new DiscoveryService(repository, youtube, ownerId);

  await restartedService.recoverStaleJobs();
  assert.equal(repository.jobs.get(job.id)?.status, "paused");
  assert.equal(repository.jobs.get(activeJob.id)?.status, "running");
  assert.equal(repository.progress.get(job.id)?.next_page_token, "saved-page");
  await restartedService.resume(job.id);
  await waitFor(() => repository.jobs.get(job.id)?.status === "completed");
  assert.equal(repository.progress.get(job.id)?.pages_processed, 1);
});

test("only one concurrent worker can claim a queued job", async () => {
  const repository = createFakeRepository();
  const job = await repository.createJob(ownerId, "Life on the Road Trucking");
  const [first, second] = await Promise.all([
    repository.claimScrapeJob(ownerId, job.id, "worker-one", 90),
    repository.claimScrapeJob(ownerId, job.id, "worker-two", 90),
  ]);
  assert.equal(Number(Boolean(first)) + Number(Boolean(second)), 1);
});
