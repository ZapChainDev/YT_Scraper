grant select, insert, update, delete
  on public.channels,
     public.scrape_jobs,
     public.search_progress,
     public.channel_emails
  to service_role;
