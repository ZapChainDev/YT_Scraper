alter table public.channels
  add column category text;

create index channels_owner_category_idx
  on public.channels (owner_id, category);

create table public.contact_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  contacted_at date not null default current_date,
  contact_method text not null check (length(btrim(contact_method)) > 0),
  message_notes text,
  reply_received boolean not null default false,
  next_follow_up_at date,
  created_at timestamptz not null default now()
);

create index contact_history_owner_channel_contacted_idx
  on public.contact_history (owner_id, channel_id, contacted_at desc);

create index contact_history_owner_follow_up_idx
  on public.contact_history (owner_id, next_follow_up_at)
  where next_follow_up_at is not null;

create index contact_history_owner_reply_idx
  on public.contact_history (owner_id)
  where reply_received;

alter table public.contact_history enable row level security;

revoke all on public.contact_history from anon, public;
grant select, insert, update, delete on public.contact_history to authenticated;
grant all on public.contact_history to service_role;

create policy "Owners can manage their contact history"
  on public.contact_history
  for all
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.channels
      where channels.id = contact_history.channel_id
        and channels.owner_id = (select auth.uid())
    )
  )
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.channels
      where channels.id = contact_history.channel_id
        and channels.owner_id = (select auth.uid())
    )
  );
