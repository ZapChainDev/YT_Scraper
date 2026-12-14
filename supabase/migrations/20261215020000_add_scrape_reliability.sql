create table public.scrape_job_activity (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.scrape_jobs (id) on delete cascade,
  event_type text not null check (event_type in (
    'discovered',
    'skipped',
    'failed',
    'batch_completed',
    'job_started',
    'job_paused',
    'job_stopped',
    'job_resumed',
    'worker_stale'
  )),
  youtube_channel_id text,
  channel_name text,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index scrape_jobs_heartbeat_idx
  on public.scrape_jobs (status, last_heartbeat_at)
  where status in ('running', 'pause_requested');

create index scrape_job_activity_owner_job_created_idx
  on public.scrape_job_activity (owner_id, job_id, created_at desc);

alter table public.scrape_job_activity enable row level security;

revoke all on public.scrape_job_activity from anon, public;
grant select, insert on public.scrape_job_activity to authenticated;
grant all on public.scrape_job_activity to service_role;

create policy "Owners can read their scrape activity"
  on public.scrape_job_activity
  for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.scrape_jobs
      where scrape_jobs.id = scrape_job_activity.job_id
        and scrape_jobs.owner_id = (select auth.uid())
    )
  );

create policy "Owners can insert their scrape activity"
  on public.scrape_job_activity
  for insert
  to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.scrape_jobs
      where scrape_jobs.id = scrape_job_activity.job_id
        and scrape_jobs.owner_id = (select auth.uid())
    )
  );

create or replace function public.create_scrape_job(
  p_owner_id uuid,
  p_search_term text
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  created_job public.scrape_jobs%rowtype;
begin
  insert into public.scrape_jobs (owner_id, search_terms, status)
  values (p_owner_id, array[p_search_term], 'queued')
  returning * into created_job;

  insert into public.search_progress (job_id, search_term, status)
  values (created_job.id, p_search_term, 'pending');

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, message, details
  )
  values (
    p_owner_id,
    created_job.id,
    'job_started',
    format('Started search: %s', p_search_term),
    jsonb_build_object('search_term', p_search_term)
  );

  return next created_job;
  return;
end;
$$;

create or replace function public.claim_scrape_job(
  p_job_id uuid,
  p_owner_id uuid,
  p_worker_id text,
  p_stale_after_seconds integer
)
returns setof public.scrape_jobs
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  update public.scrape_jobs
  set status = 'running',
      worker_id = p_worker_id,
      started_at = coalesce(started_at, now()),
      last_heartbeat_at = now(),
      updated_at = now(),
      error_message = null
  where id = p_job_id
    and owner_id = p_owner_id
    and (
      status = 'queued'
      or (
        status = 'running'
        and (
          last_heartbeat_at is null
          or last_heartbeat_at < now() - make_interval(secs => p_stale_after_seconds)
        )
      )
    )
  returning *;
$$;

create or replace function public.finish_scrape_batch(
  p_job_id uuid,
  p_owner_id uuid,
  p_worker_id text,
  p_progress_id uuid,
  p_next_page_token text,
  p_processed_count integer,
  p_discovered_count integer,
  p_activity jsonb
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  current_job public.scrape_jobs%rowtype;
  next_status text;
  skipped_count integer;
begin
  select *
    into current_job
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id
    for update;

  if not found
    or current_job.worker_id is distinct from p_worker_id
    or current_job.status not in ('running', 'pause_requested')
  then
    return;
  end if;

  if not exists (
    select 1
    from public.search_progress
    where id = p_progress_id
      and job_id = p_job_id
  ) then
    raise exception 'Search checkpoint does not belong to this job.';
  end if;

  next_status := case
    when current_job.status = 'pause_requested' then 'paused'
    when p_next_page_token is null then 'completed'
    else 'running'
  end;
  skipped_count := p_processed_count - p_discovered_count;

  update public.search_progress
  set page_token = search_progress.next_page_token,
      next_page_token = p_next_page_token,
      pages_processed = pages_processed + 1,
      items_processed = items_processed + p_processed_count,
      status = next_status,
      last_checkpoint_at = now(),
      updated_at = now()
  where id = p_progress_id
    and job_id = p_job_id;

  update public.scrape_jobs
  set status = next_status,
      worker_id = case when next_status = 'running' then p_worker_id else null end,
      channels_discovered = channels_discovered + p_discovered_count,
      channels_processed = channels_processed + p_processed_count,
      last_heartbeat_at = now(),
      paused_at = case when next_status = 'paused' then now() else null end,
      completed_at = case when next_status = 'completed' then now() else null end,
      error_message = null,
      updated_at = now()
  where id = p_job_id
    and owner_id = p_owner_id;

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, youtube_channel_id, channel_name, message, details
  )
  select
    p_owner_id,
    p_job_id,
    item.event_type,
    item.youtube_channel_id,
    item.channel_name,
    item.message,
    coalesce(item.details, '{}'::jsonb)
  from jsonb_to_recordset(coalesce(p_activity, '[]'::jsonb)) as item(
    event_type text,
    youtube_channel_id text,
    channel_name text,
    message text,
    details jsonb
  );

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, message, details
  )
  values (
    p_owner_id,
    p_job_id,
    'batch_completed',
    format(
      'Processed %s channels: %s discovered, %s skipped as duplicates.',
      p_processed_count,
      p_discovered_count,
      skipped_count
    ),
    jsonb_build_object(
      'processed', p_processed_count,
      'discovered', p_discovered_count,
      'skipped', skipped_count,
      'failed', 0
    )
  );

  if next_status = 'paused' then
    insert into public.scrape_job_activity (
      owner_id, job_id, event_type, message
    )
    values (
      p_owner_id,
      p_job_id,
      'job_paused',
      'Search paused after saving the current batch checkpoint.'
    );
  end if;

  return query
    select *
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;
  return;
end;
$$;

create or replace function public.resume_scrape_job(
  p_job_id uuid,
  p_owner_id uuid
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.scrape_jobs
  set status = 'queued',
      worker_id = null,
      error_message = null,
      paused_at = null,
      completed_at = null,
      updated_at = now()
  where id = p_job_id
    and owner_id = p_owner_id
    and status in ('paused', 'failed');

  if not found then
    return;
  end if;

  update public.search_progress
  set status = 'pending',
      updated_at = now()
  where job_id = p_job_id
    and status != 'completed';

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, message
  )
  values (
    p_owner_id,
    p_job_id,
    'job_resumed',
    'Search queued to resume from its last saved checkpoint.'
  );

  return query
    select *
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;
  return;
end;
$$;

create or replace function public.pause_scrape_job(
  p_job_id uuid,
  p_owner_id uuid,
  p_worker_id text default null
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  next_status text;
begin
  update public.scrape_jobs
  set status = case
        when p_worker_id is not null then 'paused'
        when status = 'running' then 'pause_requested'
        else 'paused'
      end,
      worker_id = case when p_worker_id is not null then null else worker_id end,
      paused_at = case
        when p_worker_id is not null or status = 'queued' then now()
        else paused_at
      end,
      updated_at = now()
  where id = p_job_id
    and owner_id = p_owner_id
    and (
      (p_worker_id is null and status in ('queued', 'running'))
      or (
        p_worker_id is not null
        and status = 'pause_requested'
        and worker_id = p_worker_id
      )
    );

  if not found then
    return;
  end if;

  select status
    into next_status
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;

  if next_status = 'paused' then
    update public.search_progress
    set status = 'paused',
        updated_at = now()
    where job_id = p_job_id
      and status in ('pending', 'running');

    insert into public.scrape_job_activity (
      owner_id, job_id, event_type, message
    )
    values (p_owner_id, p_job_id, 'job_paused', 'Queued search paused.');
  end if;

  return query
    select *
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;
  return;
end;
$$;

create or replace function public.stop_scrape_job(
  p_job_id uuid,
  p_owner_id uuid
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.scrape_jobs
  set status = 'cancelled',
      worker_id = null,
      updated_at = now()
  where id = p_job_id
    and owner_id = p_owner_id
    and status not in ('completed', 'cancelled');

  if not found then
    return;
  end if;

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, message
  )
  values (p_owner_id, p_job_id, 'job_stopped', 'Search stopped by the user.');

  return query
    select *
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;
  return;
end;
$$;

create or replace function public.fail_scrape_job(
  p_job_id uuid,
  p_owner_id uuid,
  p_worker_id text,
  p_error_message text,
  p_channel_name text,
  p_youtube_channel_id text
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.scrape_jobs
  set status = 'failed',
      worker_id = null,
      error_message = left(p_error_message, 2000),
      updated_at = now()
  where id = p_job_id
    and owner_id = p_owner_id
    and worker_id = p_worker_id
    and status in ('running', 'pause_requested');

  if not found then
    return;
  end if;

  update public.search_progress
  set status = 'failed',
      updated_at = now()
  where job_id = p_job_id
    and status = 'running';

  insert into public.scrape_job_activity (
    owner_id, job_id, event_type, youtube_channel_id, channel_name, message
  )
  values (
    p_owner_id,
    p_job_id,
    'failed',
    p_youtube_channel_id,
    p_channel_name,
    left(p_error_message, 2000)
  );

  return query
    select *
    from public.scrape_jobs
    where id = p_job_id
      and owner_id = p_owner_id;
  return;
end;
$$;

create or replace function public.recover_stale_scrape_jobs(
  p_owner_id uuid,
  p_stale_after_seconds integer
)
returns setof public.scrape_jobs
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  stale_job public.scrape_jobs%rowtype;
begin
  for stale_job in
    select *
      from public.scrape_jobs
      where owner_id = p_owner_id
        and status in ('running', 'pause_requested')
        and (
          last_heartbeat_at is null
          or last_heartbeat_at < now() - make_interval(secs => p_stale_after_seconds)
        )
      for update skip locked
  loop
    update public.scrape_jobs
    set status = 'paused',
        worker_id = null,
        paused_at = now(),
        error_message = 'Worker heartbeat expired; resume to continue from the last checkpoint.',
        updated_at = now()
    where id = stale_job.id
      and owner_id = p_owner_id;

    update public.search_progress
    set status = 'paused',
        updated_at = now()
    where job_id = stale_job.id
      and status in ('pending', 'running');

    insert into public.scrape_job_activity (
      owner_id, job_id, event_type, message
    )
    values (
      p_owner_id,
      stale_job.id,
      'worker_stale',
      'Worker heartbeat expired; job paused at its last saved checkpoint.'
    );

    return query
      select *
      from public.scrape_jobs
      where id = stale_job.id
        and owner_id = p_owner_id;
  end loop;
  return;
end;
$$;

revoke all on function public.claim_scrape_job(uuid, uuid, text, integer)
  from public, anon, authenticated;
revoke all on function public.create_scrape_job(uuid, text)
  from public, anon, authenticated;
revoke all on function public.finish_scrape_batch(uuid, uuid, text, uuid, text, integer, integer, jsonb)
  from public, anon, authenticated;
revoke all on function public.resume_scrape_job(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.pause_scrape_job(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.stop_scrape_job(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.fail_scrape_job(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.recover_stale_scrape_jobs(uuid, integer)
  from public, anon, authenticated;

grant execute on function public.claim_scrape_job(uuid, uuid, text, integer)
  to service_role;
grant execute on function public.create_scrape_job(uuid, text)
  to service_role;
grant execute on function public.finish_scrape_batch(uuid, uuid, text, uuid, text, integer, integer, jsonb)
  to service_role;
grant execute on function public.resume_scrape_job(uuid, uuid)
  to service_role;
grant execute on function public.pause_scrape_job(uuid, uuid, text)
  to service_role;
grant execute on function public.stop_scrape_job(uuid, uuid)
  to service_role;
grant execute on function public.fail_scrape_job(uuid, uuid, text, text, text, text)
  to service_role;
grant execute on function public.recover_stale_scrape_jobs(uuid, integer)
  to service_role;
