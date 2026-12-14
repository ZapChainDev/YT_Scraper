export type EmailStatus =
  | "not_checked"
  | "email_found"
  | "manual_verification_required"
  | "not_found"
  | "needs_review";

export type EmailCollectionMethod =
  | "youtube_channel_description"
  | "youtube_video_description"
  | "linked_website"
  | "manual_verification";

export type ChannelEmailRow = {
  id: string;
  owner_id: string;
  channel_id: string;
  email: string;
  normalized_email: string;
  source_url: string;
  collection_method: EmailCollectionMethod;
  email_type: "public" | "manual";
  created_at: string;
  last_seen_at: string;
};

export type ChannelWithEmails = ChannelRow & {
  email_records: ChannelEmailRow[];
};

export type ContactHistoryRow = {
  id: string;
  owner_id: string;
  channel_id: string;
  contacted_at: string;
  contact_method: string;
  message_notes: string | null;
  reply_received: boolean;
  next_follow_up_at: string | null;
  created_at: string;
};

export type ContactHistoryInsert = Omit<
  ContactHistoryRow,
  "id" | "created_at"
> & {
  id?: string;
  created_at?: string;
};

export type FollowUpItem = ContactHistoryRow & {
  channel_name: string;
  channel_url: string;
  email: string | null;
};

export type PipelineStatus =
  | "new_lead"
  | "qualified"
  | "ready_to_contact"
  | "contacted"
  | "replied"
  | "interested"
  | "follow_up"
  | "not_interested"
  | "disqualified";

export type DiscoveryStatus =
  | "discovered"
  | "queued"
  | "processing"
  | "processed"
  | "failed"
  | "skipped";

export type JobStatus =
  | "draft"
  | "queued"
  | "running"
  | "pause_requested"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type ProgressStatus = "pending" | "running" | "paused" | "completed" | "failed";

export type ScrapeActivityType =
  | "discovered"
  | "skipped"
  | "failed"
  | "batch_completed"
  | "job_started"
  | "job_paused"
  | "job_stopped"
  | "job_resumed"
  | "worker_stale";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ScrapeJobActivityRow = {
  id: string;
  owner_id: string;
  job_id: string;
  event_type: ScrapeActivityType;
  youtube_channel_id: string | null;
  channel_name: string | null;
  message: string;
  details: Json;
  created_at: string;
};

export type ScrapeJobActivityInsert = Omit<
  ScrapeJobActivityRow,
  "id" | "created_at"
> & {
  id?: string;
  created_at?: string;
};

export type ChannelRow = {
  id: string;
  owner_id: string;
  youtube_channel_id: string;
  channel_name: string;
  channel_url: string;
  description: string | null;
  subscriber_count: number | null;
  view_count: number | null;
  video_count: number | null;
  country_code: string | null;
  location_status: "US" | "non-US" | "unknown";
  email: string | null;
  email_status: EmailStatus;
  discovery_status: DiscoveryStatus;
  pipeline_status: PipelineStatus;
  category: string | null;
  notes: string | null;
  first_discovered_at: string;
  last_seen_at: string;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ChannelInsert = {
  owner_id: string;
  youtube_channel_id: string;
  channel_name: string;
  channel_url: string;
  description?: string | null;
  subscriber_count?: number | null;
  view_count?: number | null;
  video_count?: number | null;
  country_code?: string | null;
  location_status?: ChannelRow["location_status"];
  email?: string | null;
  email_status?: EmailStatus;
  discovery_status?: DiscoveryStatus;
  pipeline_status?: PipelineStatus;
  category?: string | null;
  notes?: string | null;
  first_discovered_at?: string;
  last_seen_at?: string;
  last_checked_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type ChannelEmailInsert = Omit<
  ChannelEmailRow,
  "id" | "created_at" | "last_seen_at"
> & {
  id?: string;
  created_at?: string;
  last_seen_at?: string;
};

export type ScrapeJobRow = {
  id: string;
  owner_id: string;
  search_terms: string[];
  status: JobStatus;
  worker_id: string | null;
  started_at: string | null;
  paused_at: string | null;
  completed_at: string | null;
  last_heartbeat_at: string | null;
  channels_discovered: number;
  channels_processed: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

export type ScrapeJobInsert = {
  owner_id: string;
  search_terms: string[];
  status?: JobStatus;
};

export type SearchProgressRow = {
  id: string;
  job_id: string;
  search_term: string;
  page_token: string | null;
  next_page_token: string | null;
  pages_processed: number;
  items_processed: number;
  status: ProgressStatus;
  last_checkpoint_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SearchProgressInsert = {
  job_id: string;
  search_term: string;
  status?: ProgressStatus;
};

type Table<Row, Insert, Update> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      channels: Table<ChannelRow, ChannelInsert, Partial<ChannelInsert>>;
      channel_emails: Table<
        ChannelEmailRow,
        ChannelEmailInsert,
        Partial<ChannelEmailInsert>
      >;
      contact_history: Table<
        ContactHistoryRow,
        ContactHistoryInsert,
        Partial<ContactHistoryInsert>
      >;
      scrape_jobs: Table<ScrapeJobRow, ScrapeJobInsert, Partial<ScrapeJobRow>>;
      scrape_job_activity: Table<
        ScrapeJobActivityRow,
        ScrapeJobActivityInsert,
        Partial<ScrapeJobActivityInsert>
      >;
      search_progress: Table<
        SearchProgressRow,
        SearchProgressInsert,
        Partial<SearchProgressRow>
      >;
    };
    Views: Record<string, never>;
    Functions: {
      create_scrape_job: {
        Args: { p_owner_id: string; p_search_term: string };
        Returns: ScrapeJobRow[];
      };
      claim_scrape_job: {
        Args: {
          p_job_id: string;
          p_owner_id: string;
          p_worker_id: string;
          p_stale_after_seconds: number;
        };
        Returns: ScrapeJobRow[];
      };
      finish_scrape_batch: {
        Args: {
          p_job_id: string;
          p_owner_id: string;
          p_worker_id: string;
          p_progress_id: string;
          p_next_page_token: string | null;
          p_processed_count: number;
          p_discovered_count: number;
          p_activity: Json;
        };
        Returns: ScrapeJobRow[];
      };
      resume_scrape_job: {
        Args: { p_job_id: string; p_owner_id: string };
        Returns: ScrapeJobRow[];
      };
      pause_scrape_job: {
        Args: {
          p_job_id: string;
          p_owner_id: string;
          p_worker_id: string | null;
        };
        Returns: ScrapeJobRow[];
      };
      stop_scrape_job: {
        Args: { p_job_id: string; p_owner_id: string };
        Returns: ScrapeJobRow[];
      };
      fail_scrape_job: {
        Args: {
          p_job_id: string;
          p_owner_id: string;
          p_worker_id: string;
          p_error_message: string;
          p_channel_name: string | null;
          p_youtube_channel_id: string | null;
        };
        Returns: ScrapeJobRow[];
      };
      recover_stale_scrape_jobs: {
        Args: { p_owner_id: string; p_stale_after_seconds: number };
        Returns: ScrapeJobRow[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
