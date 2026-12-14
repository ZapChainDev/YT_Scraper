create table public.channels (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  youtube_channel_id text not null,
  channel_name text not null,
  channel_url text not null,
  description text,
  subscriber_count bigint check (subscriber_count is null or subscriber_count >= 0),
  email text,
  email_status text not null default 'not_checked'
    check (email_status in (
      'not_checked',
      'found_public',
      'manual_required',
      'found_manual',
      'not_found',
      'invalid_format',
      'needs_review'
    )),
  discovery_status text not null default 'discovered'
    check (discovery_status in (
      'discovered',
      'queued',
      'processing',
      'processed',
      'failed',
      'skipped'
    )),
  notes text,
  first_discovered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channels_youtube_channel_id_key unique (youtube_channel_id)
);

create table public.scrape_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  search_terms text[] not null default '{}',
  status text not null default 'draft'
    check (status in (
      'draft',
      'queued',
      'running',
      'pause_requested',
      'paused',
      'completed',
      'failed',
      'cancelled'
    )),
  worker_id text,
  started_at timestamptz,
  paused_at timestamptz,
  completed_at timestamptz,
  last_heartbeat_at timestamptz,
  channels_discovered integer not null default 0 check (channels_discovered >= 0),
  channels_processed integer not null default 0 check (channels_processed >= 0),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.search_progress (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.scrape_jobs (id) on delete cascade,
  search_term text not null,
  page_token text,
  next_page_token text,
  pages_processed integer not null default 0 check (pages_processed >= 0),
  items_processed integer not null default 0 check (items_processed >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'paused', 'completed', 'failed')),
  last_checkpoint_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint search_progress_job_search_term_key unique (job_id, search_term)
);

create index channels_owner_id_idx on public.channels (owner_id);
create index channels_email_status_idx on public.channels (owner_id, email_status);
create index channels_discovery_status_idx on public.channels (owner_id, discovery_status);
create index scrape_jobs_owner_status_idx on public.scrape_jobs (owner_id, status);
create index search_progress_job_id_idx on public.search_progress (job_id);

alter table public.channels enable row level security;
alter table public.scrape_jobs enable row level security;
alter table public.search_progress enable row level security;

revoke all on public.channels, public.scrape_jobs, public.search_progress from anon, public;
grant select, insert, update, delete
  on public.channels, public.scrape_jobs, public.search_progress
  to authenticated;

create policy "Owners can manage their channels"
  on public.channels
  for all
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "Owners can manage their scrape jobs"
  on public.scrape_jobs
  for all
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "Owners can manage progress for their jobs"
  on public.search_progress
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.scrape_jobs as job
      where job.id = search_progress.job_id
        and job.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.scrape_jobs as job
      where job.id = search_progress.job_id
        and job.owner_id = (select auth.uid())
    )
  );
