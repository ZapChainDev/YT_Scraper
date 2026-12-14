alter table public.channels
  add column view_count bigint check (view_count is null or view_count >= 0),
  add column video_count bigint check (video_count is null or video_count >= 0),
  add column country_code text,
  add column location_status text not null default 'unknown'
    check (location_status in ('US', 'non-US', 'unknown'));
