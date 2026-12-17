-- Users are managed by Supabase Auth (auth.users: id, email, created_at).
create table public.mow_projects (
  id uuid primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120), description text not null default '' check (char_length(description) <= 1000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (user_id, id)
);
create table public.mow_documents (
  id uuid primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, project_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 200), body text not null default '' check (char_length(body) <= 1000000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), last_saved_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0), last_mutation_id uuid not null,
  unique (user_id, id), foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade
);
create table public.mow_characters (
  id uuid primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, project_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80), created_at timestamptz not null default now(),
  foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade
);
create unique index mow_character_unique on public.mow_characters (user_id, project_id, lower(normalize(btrim(name), NFC)));
create table public.mow_summaries (
  id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade,
  project_id uuid, document_id uuid, summary text not null default '' check (char_length(summary) <= 20000),
  analysis_version integer not null default 0 check (analysis_version >= 0), names text[] not null default '{}',
  state text not null default 'ready' check (state in ('ready', 'running', 'failed')),
  updated_at timestamptz not null default now(),
  check (project_id is not null or document_id is not null), check (analysis_version = 0 or document_id is not null),
  unique nulls not distinct (user_id, project_id, document_id, analysis_version),
  foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade,
  foreign key (user_id, document_id) references public.mow_documents (user_id, id) on delete cascade
);
create table public.mow_name_change_history (
  id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade,
  project_id uuid not null, old_name text not null, new_name text not null,
  changes jsonb not null check (jsonb_typeof(changes) = 'array'), changed_at timestamptz not null default now(),
  foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade
);
create index mow_documents_project on public.mow_documents (user_id, project_id);
create index mow_character_project on public.mow_characters (user_id, project_id);
create index mow_summary_document on public.mow_summaries (user_id, document_id);
create index mow_history_project on public.mow_name_change_history (user_id, project_id, changed_at desc);

do $$ declare t text; begin
  foreach t in array array['mow_projects','mow_documents','mow_characters','mow_summaries','mow_name_change_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('create policy mow_owner on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;
grant update, delete on public.mow_projects, public.mow_documents, public.mow_characters, public.mow_summaries to authenticated;

create function public.mow_summary_scope() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.document_id is not null and not exists (
    select 1 from public.mow_documents d where d.id = new.document_id and d.user_id = new.user_id and d.project_id is not distinct from new.project_id
  ) then raise exception 'MOW_SCOPE' using errcode = '23503'; end if;
  return new;
end $$;
create trigger mow_summary_scope before insert or update on public.mow_summaries for each row execute function public.mow_summary_scope();

create function public.mow_document_moved() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.project_id is distinct from old.project_id then
    update public.mow_summaries set project_id = new.project_id where user_id = new.user_id and document_id = new.id;
  end if;
  return new;
end $$;
create trigger mow_document_moved after update of project_id on public.mow_documents for each row execute function public.mow_document_moved();

create function public.mow_workspace() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'projects', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.created_at) from public.mow_projects p), '[]'::jsonb),
    'manuscripts', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id' - 'last_mutation_id' order by d.last_saved_at desc) from public.mow_documents d), '[]'::jsonb),
    'characters', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.created_at) from public.mow_characters c), '[]'::jsonb),
    'summaries', coalesce((select jsonb_agg(to_jsonb(s) - 'user_id') from public.mow_summaries s left join public.mow_documents d on d.id = s.document_id where s.analysis_version = 0 or s.analysis_version = d.version), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(to_jsonb(h) - 'user_id' order by h.changed_at desc) from public.mow_name_change_history h), '[]'::jsonb)
  );
$$;

create function public.mow_save_document(p_id uuid, p_project uuid, p_title text, p_body text, p_version integer, p_mutation uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare current_doc public.mow_documents; saved public.mow_documents;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text, 5184));
  select * into current_doc from public.mow_documents where id = p_id and user_id = auth.uid() for update;
  if found then
    if current_doc.last_mutation_id = p_mutation then return to_jsonb(current_doc) - 'user_id' - 'last_mutation_id'; end if;
    if current_doc.version <> p_version then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
    update public.mow_documents set project_id = p_project, title = p_title, body = p_body,
      updated_at = now(), last_saved_at = now(), version = version + 1, last_mutation_id = p_mutation
      where id = p_id and user_id = auth.uid() returning * into saved;
  elsif p_version = 0 then
    insert into public.mow_documents(id, project_id, title, body, last_mutation_id) values (p_id, p_project, p_title, p_body, p_mutation) returning * into saved;
  else raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
  return to_jsonb(saved) - 'user_id' - 'last_mutation_id';
end $$;

create function public.mow_write(p_command jsonb) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  kind text := p_command->>'kind'; item uuid := (p_command->>'id')::uuid; target uuid := (p_command->>'projectId')::uuid;
  new_name text := normalize(btrim(p_command->>'name'), NFC); previous public.mow_characters; author uuid := auth.uid();
  affected jsonb; changes jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(author::text, 5184));
  case kind
    when 'createProject' then
      insert into public.mow_projects(id,title,description) values (item,p_command->>'title',p_command->>'description');
    when 'editProject' then
      update public.mow_projects set title = p_command->>'title', description = p_command->>'description', updated_at = now() where id = item and user_id = author;
      if not found then raise exception 'MOW_MISSING' using errcode = 'P0002'; end if;
    when 'deleteProject' then
      if (select count(*) from public.mow_documents where user_id = author and project_id = item) <> (p_command->>'documentCount')::integer then
        raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
      delete from public.mow_projects where id = item and user_id = author;
      if not found then raise exception 'MOW_MISSING' using errcode = 'P0002'; end if;
    when 'addCharacter' then
      insert into public.mow_characters(id,project_id,name) values (item,target,new_name);
    when 'removeCharacter' then
      delete from public.mow_characters where id = item and project_id = target and user_id = author;
      if not found then raise exception 'MOW_MISSING' using errcode = 'P0002'; end if;
    when 'renameCharacter' then
      select * into previous from public.mow_characters where id = item and project_id = target and user_id = author for update;
      if not found or previous.name is distinct from p_command->>'oldName' then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
      if coalesce((p_command->>'bulk')::boolean,false) then
        select coalesce(jsonb_object_agg(d.id::text,d.version),'{}'::jsonb) into affected from public.mow_documents d
          where d.project_id = target and d.user_id = author and (strpos(d.title,previous.name)>0 or strpos(d.body,previous.name)>0);
        if affected is distinct from p_command->'expected' then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'beforeVersion',d.version,'afterVersion',d.version + 1,
          'titleCount',(char_length(d.title)-char_length(replace(d.title,previous.name,'')))/char_length(previous.name),
          'bodyCount',(char_length(d.body)-char_length(replace(d.body,previous.name,'')))/char_length(previous.name))),'[]'::jsonb) into changes
          from public.mow_documents d where d.user_id = author and affected ? d.id::text;
        update public.mow_documents d set title = replace(d.title,previous.name,new_name), body = replace(d.body,previous.name,new_name),
          version = d.version + 1, updated_at = now(), last_saved_at = now(), last_mutation_id = gen_random_uuid()
          where d.user_id = author and affected ? d.id::text;
      else changes := '[]'::jsonb; end if;
      update public.mow_characters set name = new_name where id = item and user_id = author;
      insert into public.mow_name_change_history(project_id,old_name,new_name,changes) values(target,previous.name,new_name,changes);
    when 'saveSummary' then
      insert into public.mow_summaries(project_id,document_id,summary) values (target,item,p_command->>'summary')
        on conflict (user_id,project_id,document_id,analysis_version) do update set summary = excluded.summary, updated_at = now();
    else raise exception 'MOW_INVALID' using errcode = '22023';
  end case;
  return public.mow_workspace();
end $$;

create function public.mow_begin_analysis(p_id uuid,p_version integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare d public.mow_documents; claimed uuid;
begin
  select * into d from public.mow_documents where id = p_id and version = p_version and user_id = auth.uid() for update;
  if not found then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
  if char_length(btrim(d.body)) = 0 or char_length(d.body) > 30000 then raise exception 'MOW_LENGTH' using errcode = '22023'; end if;
  insert into public.mow_summaries(project_id,document_id,analysis_version,state) values (d.project_id,d.id,d.version,'running')
    on conflict (user_id,project_id,document_id,analysis_version) do update set state = 'running', updated_at = now()
    where mow_summaries.state = 'failed' or (mow_summaries.state = 'running' and mow_summaries.updated_at < now() - interval '3 minutes')
    returning id into claimed;
  if claimed is null then
    return jsonb_build_object('state',(select s.state from public.mow_summaries s where s.document_id=d.id and s.analysis_version=d.version and s.user_id=d.user_id));
  end if;
  return jsonb_build_object('state','claimed','id',claimed,'title',d.title,'body',d.body);
end $$;

create function public.mow_finish_analysis(p_claim uuid,p_names text[],p_summary text,p_success boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.mow_summaries set names=p_names, summary=p_summary, state=case when p_success then 'ready' else 'failed' end, updated_at=now()
    where id=p_claim and user_id=auth.uid() and analysis_version>0 and state='running';
  return found;
end $$;

revoke all on function public.mow_summary_scope(), public.mow_document_moved(), public.mow_workspace(), public.mow_save_document(uuid,uuid,text,text,integer,uuid), public.mow_write(jsonb), public.mow_begin_analysis(uuid,integer), public.mow_finish_analysis(uuid,text[],text,boolean) from public, anon, authenticated;
grant execute on function public.mow_workspace(), public.mow_save_document(uuid,uuid,text,text,integer,uuid), public.mow_write(jsonb), public.mow_begin_analysis(uuid,integer), public.mow_finish_analysis(uuid,text[],text,boolean) to authenticated;
