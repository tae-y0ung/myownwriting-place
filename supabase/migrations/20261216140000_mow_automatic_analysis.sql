create table public.mow_ai_preferences (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  automatic boolean not null default false
);

-- A document run follows the document even if it moves to another project.
-- A project run is keyed by the ordered set of summaries it was based on.
create table public.mow_ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  document_id uuid, project_id uuid, input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  source_version integer not null default 0,
  state text not null default 'queued' check (state in ('queued','running','ready','failed')),
  attempt uuid, error_code text, summary text not null default '' check (char_length(summary) <= 5000),
  names jsonb not null default '[]'::jsonb check (jsonb_typeof(names) = 'array' and jsonb_array_length(names) <= 100),
  started_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
  check ((document_id is null) <> (project_id is null)),
  unique nulls not distinct (user_id,document_id,project_id,input_hash),
  foreign key (user_id,document_id) references public.mow_documents(user_id,id) on delete cascade,
  foreign key (user_id,project_id) references public.mow_projects(user_id,id) on delete cascade
);
create index mow_ai_document_latest on public.mow_ai_runs(user_id,document_id,source_version desc) where document_id is not null;
create index mow_ai_project_latest on public.mow_ai_runs(user_id,project_id,started_at desc) where project_id is not null;

alter table public.mow_ai_preferences enable row level security;
alter table public.mow_ai_runs enable row level security;
revoke all on public.mow_ai_preferences, public.mow_ai_runs from public, anon, authenticated;
grant select,insert,update on public.mow_ai_preferences, public.mow_ai_runs to authenticated;
create policy mow_owner on public.mow_ai_preferences for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mow_owner on public.mow_ai_runs for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function public.mow_ai_hash(p_data text) returns text language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(p_data,'UTF8')),'hex');
$$;

-- Carry forward previous successful results on the exact saved revision.
-- Non-current legacy results remain available as a fallback in the overview.
insert into public.mow_ai_runs(user_id,document_id,input_hash,source_version,state,summary,names,started_at,updated_at)
select d.user_id,d.id,public.mow_ai_hash(d.body),d.version,'ready',left(s.summary,5000),
  coalesce((select jsonb_agg(jsonb_build_object('name',n,'needsReview',false)) from unnest(s.names[1:100]) n),'[]'::jsonb),s.updated_at,s.updated_at
from public.mow_documents d join public.mow_summaries s on s.document_id=d.id and s.user_id=d.user_id
where s.analysis_version=d.version and s.state='ready';

create function public.mow_ai_enqueue() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if btrim(new.body, E' \t\n\r') <> '' and exists (select 1 from public.mow_ai_preferences where user_id=new.user_id and automatic) then
    insert into public.mow_ai_runs(user_id,document_id,input_hash,source_version,state,error_code)
      values (new.user_id,new.id,public.mow_ai_hash(new.body),new.version,
        case when char_length(new.body)>120000 then 'failed' else 'queued' end,
        case when char_length(new.body)>120000 then 'length' else null end)
      on conflict (user_id,document_id,project_id,input_hash) do nothing;
  end if;
  return new;
end $$;
create trigger mow_ai_enqueue after insert or update of body on public.mow_documents for each row execute function public.mow_ai_enqueue();

create function public.mow_ai_preference(p_enabled boolean) returns boolean language sql security invoker set search_path = '' as $$
  insert into public.mow_ai_preferences(user_id,automatic) values (auth.uid(),p_enabled)
  on conflict(user_id) do update set automatic=excluded.automatic returning automatic;
$$;

create function public.mow_ai_document_start(p_id uuid,p_version integer,p_manual boolean default false,p_retry boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare d public.mow_documents; job public.mow_ai_runs; h text; names jsonb; enabled boolean;
begin
  select * into d from public.mow_documents where id=p_id and user_id=auth.uid() for update;
  if not found or d.version<>p_version then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;
  select coalesce((select automatic from public.mow_ai_preferences where user_id=auth.uid()),false) into enabled;
  if not enabled and not p_manual and not p_retry then return jsonb_build_object('state','off'); end if;
  if btrim(d.body,E' \t\n\r')='' then return jsonb_build_object('state','empty'); end if;
  if char_length(d.body)>120000 then raise exception 'MOW_LENGTH' using errcode='22023'; end if;
  h := public.mow_ai_hash(d.body);
  if p_manual then
    insert into public.mow_ai_runs(document_id,input_hash,source_version) values(d.id,h,d.version)
      on conflict (user_id,document_id,project_id,input_hash) do nothing;
  end if;
  select * into job from public.mow_ai_runs where user_id=d.user_id and document_id=d.id and input_hash=h for update;
  if not found then return jsonb_build_object('state','idle'); end if;
  if job.state='ready' then return jsonb_build_object('state','ready','cached',true,'project',d.project_id); end if;
  if job.state='failed' and not p_retry then return jsonb_build_object('state','failed'); end if;
  if job.state='running' and job.updated_at>now()-interval '150 seconds' then return jsonb_build_object('state','running'); end if;
  update public.mow_ai_runs set state='running',attempt=gen_random_uuid(),source_version=d.version,error_code=null,updated_at=clock_timestamp()
    where id=job.id returning * into job;
  select coalesce(jsonb_agg(c.name order by c.created_at),'[]'::jsonb) into names
  from (select name,created_at from public.mow_characters where user_id=d.user_id and project_id=d.project_id order by created_at limit 300) c;
  return jsonb_build_object('state','claimed','id',job.id,'attempt',job.attempt,'project',d.project_id,'body',d.body,'known',names);
end $$;

-- Preserve the latest accepted result even while a newer one is queued or failed.
create function public.mow_ai_document_result(p_id uuid,p_hash text) returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('id',r.id,'summary',r.summary,'names',r.names,'current',r.input_hash=p_hash,'updatedAt',r.updated_at)
       from public.mow_ai_runs r where r.user_id=auth.uid() and r.document_id=p_id and r.state='ready'
       order by (r.input_hash=p_hash) desc,r.source_version desc,r.updated_at desc limit 1),
    (select jsonb_build_object('id',s.id,'summary',s.summary,'names',coalesce((select jsonb_agg(jsonb_build_object('name',n,'needsReview',false)) from unnest(s.names) n),'[]'::jsonb),'current',false,'updatedAt',s.updated_at)
       from public.mow_summaries s where s.user_id=auth.uid() and s.document_id=p_id and s.analysis_version>0 and s.state='ready' order by s.analysis_version desc limit 1)
  );
$$;

create function public.mow_ai_project_source(p_project uuid) returns jsonb language sql stable security invoker set search_path = '' as $$
  with episodes as (
    select d.id,d.created_at,coalesce(nullif(s.summary,''),r.value->>'summary') as summary
    from public.mow_documents d
    left join public.mow_summaries s on s.user_id=d.user_id and s.document_id=d.id and s.analysis_version=0
    left join lateral (select public.mow_ai_document_result(d.id,public.mow_ai_hash(d.body)) as value) r on true
    where d.project_id=p_project and d.user_id=auth.uid()
  ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'summary',summary) order by created_at,id) filter (where nullif(btrim(summary),'') is not null),'[]'::jsonb) from episodes;
$$;

create function public.mow_ai_project_start(p_id uuid,p_manual boolean default false,p_retry boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare owner uuid := auth.uid(); job public.mow_ai_runs; source jsonb; h text;
begin
  perform 1 from public.mow_projects where id=p_id and user_id=owner for update;
  if not found then raise exception 'MOW_MISSING' using errcode='P0002'; end if;
  if not p_retry and not p_manual and not exists(select 1 from public.mow_ai_preferences where user_id=owner and automatic) then return jsonb_build_object('state','off'); end if;
  source := public.mow_ai_project_source(p_id);
  if source='[]'::jsonb then return jsonb_build_object('state','empty'); end if;
  h := public.mow_ai_hash(source::text);
  insert into public.mow_ai_runs(project_id,input_hash) values(p_id,h) on conflict (user_id,document_id,project_id,input_hash) do nothing;
  select * into job from public.mow_ai_runs where user_id=owner and project_id=p_id and input_hash=h for update;
  if job.state='ready' then return jsonb_build_object('state','ready','cached',true); end if;
  if job.state='failed' and not p_retry then return jsonb_build_object('state','failed'); end if;
  if job.state='running' and job.updated_at>now()-interval '150 seconds' then return jsonb_build_object('state','running'); end if;
  update public.mow_ai_runs set state='running',attempt=gen_random_uuid(),error_code=null,updated_at=clock_timestamp()
    where id=job.id returning * into job;
  return jsonb_build_object('state','claimed','id',job.id,'attempt',job.attempt,'episodes',source);
end $$;

create function public.mow_ai_finish(p_id uuid,p_attempt uuid,p_names jsonb,p_summary text,p_error text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.mow_ai_runs set names=coalesce(p_names,'[]'::jsonb),summary=coalesce(p_summary,''),error_code=p_error,
    state=case when p_error is null then 'ready' else 'failed' end,updated_at=clock_timestamp()
    where id=p_id and attempt=p_attempt and user_id=auth.uid() and state='running';
  return found;
end $$;

create function public.mow_ai_overview() returns jsonb language sql stable security invoker set search_path = '' as $$
  with docs as (
    select d.id, public.mow_ai_hash(d.body) as input_hash from public.mow_documents d where d.user_id=auth.uid()
  ), projects as (
    select p.id, nullif(public.mow_ai_project_source(p.id),'[]'::jsonb) as source from public.mow_projects p where p.user_id=auth.uid()
  ) select jsonb_build_object(
    'automatic',coalesce((select automatic from public.mow_ai_preferences where user_id=auth.uid()),false),
    'documents',coalesce((select jsonb_object_agg(d.id,jsonb_build_object(
      'state',case when current_run.state='running' and current_run.updated_at<=now()-interval '150 seconds' then 'queued' else coalesce(current_run.state,'idle') end,
      'error',current_run.error_code,'result',public.mow_ai_document_result(d.id,d.input_hash)))
      from docs d left join public.mow_ai_runs current_run on current_run.user_id=auth.uid() and current_run.document_id=d.id and current_run.input_hash=d.input_hash),'{}'::jsonb),
    'projects',coalesce((select jsonb_object_agg(p.id,jsonb_build_object(
      'state',case when current_run.state='running' and current_run.updated_at<=now()-interval '150 seconds' then 'queued' else coalesce(current_run.state,case when p.source is null then 'idle' else 'queued' end) end,
      'error',current_run.error_code,'result',shown.value))
      from projects p left join public.mow_ai_runs current_run on current_run.user_id=auth.uid() and current_run.project_id=p.id and current_run.input_hash=public.mow_ai_hash(p.source::text)
      left join lateral (select jsonb_build_object('id',r.id,'summary',r.summary,'names','[]'::jsonb,'current',coalesce(r.input_hash=public.mow_ai_hash(p.source::text),false),'updatedAt',r.updated_at) as value
        from public.mow_ai_runs r where r.user_id=auth.uid() and r.project_id=p.id and r.state='ready'
        order by (r.input_hash=public.mow_ai_hash(p.source::text)) desc nulls last,r.started_at desc limit 1) shown on true),'{}'::jsonb)
  );
$$;

revoke all on function public.mow_ai_hash(text),public.mow_ai_enqueue(),public.mow_ai_preference(boolean),public.mow_ai_document_start(uuid,integer,boolean,boolean),public.mow_ai_document_result(uuid,text),public.mow_ai_project_source(uuid),public.mow_ai_project_start(uuid,boolean,boolean),public.mow_ai_finish(uuid,uuid,jsonb,text,text),public.mow_ai_overview() from public,anon,authenticated;
grant execute on function public.mow_ai_hash(text),public.mow_ai_preference(boolean),public.mow_ai_document_start(uuid,integer,boolean,boolean),public.mow_ai_document_result(uuid,text),public.mow_ai_project_source(uuid),public.mow_ai_project_start(uuid,boolean,boolean),public.mow_ai_finish(uuid,uuid,jsonb,text,text),public.mow_ai_overview() to authenticated;
