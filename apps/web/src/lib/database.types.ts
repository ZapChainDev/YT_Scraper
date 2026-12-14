export type EmailStatus =
  | "not_checked"
  | "email_found"
  | "manual_verification_required"
  | "not_found"
  | "needs_review";

export type ChannelEmail = {
  id: string;
  email: string;
  normalized_email: string;
  source_url: string;
  collection_method:
    | "youtube_channel_description"
    | "youtube_video_description"
    | "linked_website"
    | "manual_verification";
  email_type: "public" | "manual";
  created_at: string;
  last_seen_at: string;
};

export type ContactHistory = {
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

export type ContactHistoryDraft = Omit<
  ContactHistory,
  "id" | "owner_id" | "channel_id" | "created_at"
>;

export type FollowUpItem = ContactHistory & {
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
  discovery_status:
    | "discovered"
    | "queued"
    | "processing"
    | "processed"
    | "failed"
    | "skipped";
  pipeline_status: PipelineStatus;
  category: string | null;
  notes: string | null;
  first_discovered_at: string;
  last_seen_at: string;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ChannelWithEmails = ChannelRow & {
  email_records: ChannelEmail[];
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
  discovery_status?: ChannelRow["discovery_status"];
  pipeline_status?: PipelineStatus;
  category?: string | null;
  notes?: string | null;
  first_discovered_at?: string;
  last_seen_at?: string;
  last_checked_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type Database = {
  public: {
    Tables: {
      channels: {
        Row: ChannelRow;
        Insert: ChannelInsert;
        Update: Partial<ChannelInsert>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
