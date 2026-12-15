import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ChannelInsert,
  ChannelEmailInsert,
  ChannelEmailRow,
  ChannelRow,
  ChannelWithEmails,
  ContactHistoryInsert,
  ContactHistoryRow,
  Database,
  EmailStatus,
  FollowUpItem,
  ScrapeJobActivityInsert,
  ScrapeJobActivityRow,
  ScrapeJobRow,
  SearchProgressRow,
} from "./database.types.js";

export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "RepositoryError";
  }
}

function throwOnError(error: { message: string; code?: string } | null) {
  if (error) throw new RepositoryError(error.message, error.code);
}

function requireData<T>(
  data: T | null,
  error: { message: string; code?: string } | null,
  message: string,
): T {
  throwOnError(error);
  if (data === null) throw new RepositoryError(message);
  return data;
}

export class SupabaseRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async listChannels(ownerId: string): Promise<ChannelWithEmails[]> {
    const pageSize = 1000;
    const channels: ChannelRow[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await this.db
        .from("channels")
        .select("*")
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);
      const page = requireData(data, error, "Channel query returned no data.");
      channels.push(...page);
      if (page.length < pageSize) break;
    }

    if (channels.length === 0) return [];

    const emails = await this.listChannelEmails(
      ownerId,
      channels.map((channel) => channel.id),
    );
    const emailsByChannel = new Map<string, ChannelEmailRow[]>();
    for (const email of emails) {
      const channelEmails = emailsByChannel.get(email.channel_id) ?? [];
      channelEmails.push(email);
      emailsByChannel.set(email.channel_id, channelEmails);
    }
    return channels.map((channel) => ({
      ...channel,
      email_records: emailsByChannel.get(channel.id) ?? [],
    }));
  }

  async getChannelWithEmails(
    ownerId: string,
    channelId: string,
  ): Promise<ChannelWithEmails | null> {
    const { data, error } = await this.db
      .from("channels")
      .select("*")
      .eq("owner_id", ownerId)
      .eq("id", channelId)
      .maybeSingle();
    throwOnError(error);
    if (!data) return null;
    const emails = await this.listChannelEmails(ownerId, [channelId]);
    return {
      ...data,
      email_records: emails,
    };
  }

  async listChannelEmails(
    ownerId: string,
    channelIds: string[],
  ): Promise<ChannelEmailRow[]> {
    if (channelIds.length === 0) return [];

    const batchSize = 100;
    const emails: ChannelEmailRow[] = [];
    for (let offset = 0; offset < channelIds.length; offset += batchSize) {
      const { data, error } = await this.db
        .from("channel_emails")
        .select("*")
        .eq("owner_id", ownerId)
        .in("channel_id", channelIds.slice(offset, offset + batchSize))
        .order("created_at", { ascending: true });
      emails.push(
        ...requireData(data, error, "Channel email query returned no data."),
      );
    }
    return emails;
  }

  async listContactHistory(
    ownerId: string,
    channelId: string,
  ): Promise<ContactHistoryRow[]> {
    const { data, error } = await this.db
      .from("contact_history")
      .select("*")
      .eq("owner_id", ownerId)
      .eq("channel_id", channelId)
      .order("contacted_at", { ascending: false })
      .order("created_at", { ascending: false });
    return requireData(data, error, "Contact history query returned no data.");
  }

  async createContactHistory(
    ownerId: string,
    channelId: string,
    entry: Pick<
      ContactHistoryInsert,
      | "contacted_at"
      | "contact_method"
      | "message_notes"
      | "reply_received"
      | "next_follow_up_at"
    >,
  ): Promise<ContactHistoryRow | null> {
    const { data: channel, error: channelError } = await this.db
      .from("channels")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("id", channelId)
      .maybeSingle();
    throwOnError(channelError);
    if (!channel) return null;

    const { data, error } = await this.db
      .from("contact_history")
      .insert({
        ...entry,
        owner_id: ownerId,
        channel_id: channelId,
      })
      .select("*")
      .single();
    return requireData(data, error, "Contact history insert returned no row.");
  }

  async listFollowUps(ownerId: string): Promise<FollowUpItem[]> {
    const { data: history, error: historyError } = await this.db
      .from("contact_history")
      .select("*")
      .eq("owner_id", ownerId)
      .not("next_follow_up_at", "is", null)
      .order("next_follow_up_at", { ascending: true });
    const entries = requireData(
      history,
      historyError,
      "Follow-up query returned no data.",
    );
    if (entries.length === 0) return [];

    const channelIds = [...new Set(entries.map((entry) => entry.channel_id))];
    const { data: channels, error: channelsError } = await this.db
      .from("channels")
      .select("id,channel_name,channel_url,email")
      .eq("owner_id", ownerId)
      .in("id", channelIds);
    const channelRows = requireData(
      channels,
      channelsError,
      "Follow-up creator query returned no data.",
    );
    const channelsById = new Map(channelRows.map((channel) => [channel.id, channel]));
    return entries.flatMap((entry) => {
      const channel = channelsById.get(entry.channel_id);
      return channel
        ? [
            {
              ...entry,
              channel_name: channel.channel_name,
              channel_url: channel.channel_url,
              email: channel.email,
            },
          ]
        : [];
    });
  }

  async countRepliesReceived(ownerId: string): Promise<number> {
    const { count, error } = await this.db
      .from("contact_history")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", ownerId)
      .eq("reply_received", true);
    throwOnError(error);
    if (count === null) {
      throw new RepositoryError("Reply count query returned no count.");
    }
    return count;
  }

  async saveChannelEmail(
    email: ChannelEmailInsert,
  ): Promise<ChannelEmailRow> {
    const now = new Date().toISOString();
    const { data, error } = await this.db
      .from("channel_emails")
      .insert({ ...email, last_seen_at: now })
      .select("*")
      .single();
    if (error?.code === "23505") {
      const { data: existing, error: existingError } = await this.db
        .from("channel_emails")
        .select("*")
        .eq("owner_id", email.owner_id)
        .eq("channel_id", email.channel_id)
        .eq("normalized_email", email.normalized_email)
        .single();
      return requireData(
        existing,
        existingError,
        "Duplicate channel email could not be loaded.",
      );
    }
    return requireData(data, error, "Channel email insert returned no row.");
  }

  async updateEmailStatus(
    ownerId: string,
    channelId: string,
    status: EmailStatus,
    email: string | null,
    checked: boolean,
  ): Promise<ChannelRow | null> {
    const channel = await this.updateChannel(ownerId, channelId, {
      email_status: status,
      ...(email === null ? {} : { email }),
      ...(checked ? { last_checked_at: new Date().toISOString() } : {}),
    });
    return channel;
  }

  async createChannel(
    ownerId: string,
    channel: Omit<ChannelInsert, "owner_id">,
  ): Promise<ChannelRow> {
    const { data, error } = await this.db
      .from("channels")
      .insert({ ...channel, owner_id: ownerId })
      .select("*")
      .single();
    return requireData(data, error, "Channel insert returned no row.");
  }

  async updateChannel(
    ownerId: string,
    channelId: string,
    updates: Partial<Omit<ChannelInsert, "owner_id" | "youtube_channel_id">>,
  ): Promise<ChannelRow | null> {
    const { data, error } = await this.db
      .from("channels")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("owner_id", ownerId)
      .eq("id", channelId)
      .select("*")
      .maybeSingle();
    throwOnError(error);
    return data;
  }

  async findChannel(youtubeChannelId: string): Promise<ChannelRow | null> {
    const { data, error } = await this.db
      .from("channels")
      .select("*")
      .eq("youtube_channel_id", youtubeChannelId)
      .maybeSingle();
    throwOnError(error);
    return data;
  }

  async insertDiscoveredChannel(
    channel: Omit<ChannelInsert, "owner_id"> & { owner_id: string },
  ): Promise<string | null> {
    const existing = await this.findChannel(channel.youtube_channel_id);
    if (existing) return null;

    const { data, error } = await this.db
      .from("channels")
      .insert(channel)
      .select("id")
      .single();
    if (error?.code === "23505") return null;
    return requireData(data, error, "Discovered channel insert returned no row.").id;
  }

  async listJobs(ownerId: string): Promise<
    Array<
      ScrapeJobRow & {
        search_progress: SearchProgressRow[];
        activity: ScrapeJobActivityRow[];
      }
    >
  > {
    const { data: jobs, error } = await this.db
      .from("scrape_jobs")
      .select("*")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: false })
      .limit(25);
    const jobRows = requireData(jobs, error, "Scrape job query returned no data.");
    if (jobRows.length === 0) return [];

    const { data: progress, error: progressError } = await this.db
      .from("search_progress")
      .select("*")
      .in(
        "job_id",
        jobRows.map((job) => job.id),
      );
    const progressRows = requireData(
      progress,
      progressError,
      "Search progress query returned no data.",
    );
    const { data: activity, error: activityError } = await this.db
      .from("scrape_job_activity")
      .select("*")
      .eq("owner_id", ownerId)
      .in(
        "job_id",
        jobRows.map((job) => job.id),
      )
      .order("created_at", { ascending: false })
      .limit(100);
    const activityRows = requireData(
      activity,
      activityError,
      "Scrape activity query returned no data.",
    );
    return jobRows.map((job) => ({
      ...job,
      search_progress: progressRows.filter((item) => item.job_id === job.id),
      activity: activityRows.filter((event) => event.job_id === job.id),
    }));
  }

  async createJob(ownerId: string, searchTerm: string): Promise<ScrapeJobRow> {
    const { data, error } = await this.db.rpc("create_scrape_job", {
      p_owner_id: ownerId,
      p_search_term: searchTerm,
    });
    const jobs = requireData(data, error, "Scrape job creation returned no data.");
    if (jobs.length === 0) {
      throw new RepositoryError("Scrape job creation returned no job.");
    }
    return jobs[0];
  }

  async listQueuedJobIds(ownerId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from("scrape_jobs")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("status", "queued")
      .order("created_at", { ascending: true });
    return requireData(data, error, "Queued job query returned no data.").map(
      (job) => job.id,
    );
  }

  async claimScrapeJob(
    ownerId: string,
    jobId: string,
    workerId: string,
    staleAfterSeconds: number,
  ): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("claim_scrape_job", {
      p_job_id: jobId,
      p_owner_id: ownerId,
      p_worker_id: workerId,
      p_stale_after_seconds: staleAfterSeconds,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async heartbeatScrapeJob(
    ownerId: string,
    jobId: string,
    workerId: string,
  ): Promise<boolean> {
    const { data, error } = await this.db
      .from("scrape_jobs")
      .update({
        last_heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("owner_id", ownerId)
      .eq("id", jobId)
      .eq("worker_id", workerId)
      .in("status", ["running", "pause_requested"])
      .select("id")
      .maybeSingle();
    throwOnError(error);
    return Boolean(data);
  }

  async finishScrapeBatch(input: {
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
  }): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("finish_scrape_batch", {
      p_job_id: input.jobId,
      p_owner_id: input.ownerId,
      p_worker_id: input.workerId,
      p_progress_id: input.progressId,
      p_next_page_token: input.nextPageToken,
      p_processed_count: input.processedCount,
      p_discovered_count: input.discoveredCount,
      p_activity: input.activity,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async failClaimedScrapeJob(input: {
    ownerId: string;
    jobId: string;
    workerId: string;
    message: string;
    channelName: string | null;
    youtubeChannelId: string | null;
  }): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("fail_scrape_job", {
      p_job_id: input.jobId,
      p_owner_id: input.ownerId,
      p_worker_id: input.workerId,
      p_error_message: input.message,
      p_channel_name: input.channelName,
      p_youtube_channel_id: input.youtubeChannelId,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async recoverStaleScrapeJobs(
    ownerId: string,
    staleAfterSeconds: number,
  ): Promise<ScrapeJobRow[]> {
    const { data, error } = await this.db.rpc("recover_stale_scrape_jobs", {
      p_owner_id: ownerId,
      p_stale_after_seconds: staleAfterSeconds,
    });
    return requireData(data, error, "Stale job recovery returned no data.");
  }

  async resumeScrapeJob(
    ownerId: string,
    jobId: string,
  ): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("resume_scrape_job", {
      p_job_id: jobId,
      p_owner_id: ownerId,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async pauseScrapeJob(
    ownerId: string,
    jobId: string,
    workerId: string | null = null,
  ): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("pause_scrape_job", {
      p_job_id: jobId,
      p_owner_id: ownerId,
      p_worker_id: workerId,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async stopScrapeJob(
    ownerId: string,
    jobId: string,
  ): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db.rpc("stop_scrape_job", {
      p_job_id: jobId,
      p_owner_id: ownerId,
    });
    throwOnError(error);
    return data?.[0] ?? null;
  }

  async getJob(ownerId: string, jobId: string): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db
      .from("scrape_jobs")
      .select("*")
      .eq("owner_id", ownerId)
      .eq("id", jobId)
      .maybeSingle();
    throwOnError(error);
    return data;
  }

  async updateJob(
    ownerId: string,
    jobId: string,
    values: Partial<ScrapeJobRow>,
  ): Promise<ScrapeJobRow | null> {
    const { data, error } = await this.db
      .from("scrape_jobs")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("owner_id", ownerId)
      .eq("id", jobId)
      .select("*")
      .maybeSingle();
    throwOnError(error);
    return data;
  }

  async getProgress(jobId: string, searchTerm: string): Promise<SearchProgressRow | null> {
    const { data, error } = await this.db
      .from("search_progress")
      .select("*")
      .eq("job_id", jobId)
      .eq("search_term", searchTerm)
      .maybeSingle();
    throwOnError(error);
    return data;
  }

}
