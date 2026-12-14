alter table public.channels
  add column pipeline_status text not null default 'new_lead'
  check (pipeline_status in (
    'new_lead',
    'qualified',
    'ready_to_contact',
    'contacted',
    'replied',
    'interested',
    'follow_up',
    'not_interested',
    'disqualified'
  ));

create index channels_owner_pipeline_status_idx
  on public.channels (owner_id, pipeline_status);
