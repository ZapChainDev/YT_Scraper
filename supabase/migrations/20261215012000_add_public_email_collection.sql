create table public.channel_emails (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  email text not null,
  normalized_email text not null
    check (normalized_email = lower(trim(normalized_email))),
  source_url text not null,
  collection_method text not null
    check (collection_method in (
      'youtube_channel_description',
      'youtube_video_description',
      'linked_website',
      'manual_verification'
    )),
  email_type text not null check (email_type in ('public', 'manual')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint channel_emails_unique_per_channel
    unique (owner_id, channel_id, normalized_email)
);

insert into public.channel_emails (
  owner_id,
  channel_id,
  email,
  normalized_email,
  source_url,
  collection_method,
  email_type
)
select distinct on (channels.id, lower(trim(channels.email)))
  channels.owner_id,
  channels.id,
  trim(channels.email),
  lower(trim(channels.email)),
  channels.channel_url,
  case
    when channels.email_status = 'found_public' then 'youtube_channel_description'
    else 'manual_verification'
  end,
  case
    when channels.email_status = 'found_public' then 'public'
    else 'manual'
  end
from public.channels
where channels.email is not null
  and trim(channels.email) <> ''
  and channels.email_status <> 'invalid_format'
order by channels.id, lower(trim(channels.email));

alter table public.channels
  drop constraint if exists channels_email_status_check;

update public.channels
set email_status = case email_status
  when 'found_public' then case
    when email is null then 'not_checked'
    else 'email_found'
  end
  when 'found_manual' then case
    when email is null then 'not_checked'
    else 'email_found'
  end
  when 'manual_required' then 'manual_verification_required'
  when 'invalid_format' then 'needs_review'
  when 'not_checked' then case
    when email is null then 'not_checked'
    else 'email_found'
  end
  when 'not_found' then case
    when email is null then 'not_found'
    else 'email_found'
  end
  else email_status
end;

alter table public.channels
  add constraint channels_email_status_check
  check (email_status in (
    'not_checked',
    'email_found',
    'manual_verification_required',
    'not_found',
    'needs_review'
  ));

alter table public.channel_emails enable row level security;

revoke all on public.channel_emails from anon, public;
grant select, insert, update, delete on public.channel_emails to authenticated;

create policy "Owners can manage their channel emails"
  on public.channel_emails
  for all
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.channels
      where channels.id = channel_emails.channel_id
        and channels.owner_id = (select auth.uid())
    )
  )
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1
      from public.channels
      where channels.id = channel_emails.channel_id
        and channels.owner_id = (select auth.uid())
    )
  );
