create table public.mow_rename_batches (
  id uuid primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade,
  project_id uuid not null, old_name text not null, new_name text not null,
  scope text not null check (scope in ('current','selected','project')), fingerprint text not null,
  changes jsonb not null, character_id uuid, changed_at timestamptz not null default now(), restored_at timestamptz,
  unique (user_id,id), foreign key (user_id,project_id) references public.mow_projects(user_id,id) on delete cascade
);
create table public.mow_rename_backups (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  batch_id uuid not null, document_id uuid not null, original_title text not null, original_body text not null,
  after_version integer not null, after_hash text not null,
  primary key (batch_id,document_id), foreign key (user_id,batch_id) references public.mow_rename_batches(user_id,id) on delete cascade
);
create index mow_rename_history_index on public.mow_rename_batches(user_id,project_id,changed_at desc);
alter table public.mow_rename_batches enable row level security;
alter table public.mow_rename_backups enable row level security;
revoke all on public.mow_rename_batches,public.mow_rename_backups from public,anon,authenticated;
grant select,insert,update(restored_at) on public.mow_rename_batches to authenticated;
grant select,insert on public.mow_rename_backups to authenticated;
create policy mow_owner on public.mow_rename_batches for all to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy mow_owner on public.mow_rename_backups for all to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

-- Literal names with Unicode word boundaries. Only allow-listed particle suffixes match.
-- Spellings with 받침 are converted by pair; foreign names of unknown pronunciation keep their particle.
create function public.mow_rename_text(p_text text,p_old text,p_new text,p_offset integer default 0,p_samples integer default 0)
returns table(rewritten text,hits integer,examples jsonb) language sql immutable set search_path='' as $$
  with pattern as (
    select '(?<![[:alnum:]_])' || replace(p_old,'.',chr(92)||'.') ||
      '(에게서는|에게서|에게|한테서는|한테서|한테|께서|께|으로부터|로부터|으로는|로는|으로도|로도|으로서|로서|으로써|로써|으로|로|하고|까지|부터|처럼|보다|만큼|조차|마저|이랑|랑|이나|나|이며|며|은|는|이|가|을|를|과|와|의|도|만|에)?(?![[:alnum:]_])' as re,
      case when ascii(right(nullif(p_new,''),1)) between 44032 and 55203 then mod(ascii(right(p_new,1))-44032,28) else null end as tail
    where char_length(p_old)<=80 and p_old ~ '^[[:alpha:]][[:alnum:] .’''·-]*$'
  ), parts as (
    select a.gaps, a.tail from pattern, lateral (select regexp_split_to_array(p_text,re,'') as gaps, tail) a
  ), matches as (
    select ordinal::integer as i, m[1] as particle from pattern, lateral regexp_matches(p_text,re,'g') with ordinality as r(m,ordinal)
  ), paired as (
    select m.*, pair.ends, pair.opens, p.tail, p.gaps
    from matches m cross join parts p
    left join lateral (select v.ends,v.opens from (values ('이','가'),('은','는'),('을','를'),('과','와'),('이랑','랑'),('이나','나'),('이며','며'),
      ('으로','로'),('으로는','로는'),('으로도','로도'),('으로부터','로부터'),('으로서','로서'),('으로써','로써')) v(ends,opens)
      where m.particle in (v.ends,v.opens)) pair on true
  ), snippets as (
    select *, p_new || coalesce(case when tail is null or ends is null then particle
      when tail=0 or (tail=8 and left(opens,1)='로') then opens else ends end,'') as replacement,
      regexp_replace(right(gaps[i],140), E'^.*[.!?。！？\\n\\r]', '') as preceding,
      coalesce(substring(left(gaps[i+1],140) from E'^[^.!?。！？\\n\\r]*[.!?。！？]?'),'') as following
    from paired
  ) select coalesce((select string_agg(gaps[i]||replacement,'' order by i) from snippets),'') || p.gaps[cardinality(p.gaps)],
    cardinality(p.gaps)-1,
    coalesce((select jsonb_agg(jsonb_build_object('before',ltrim(preceding)||p_old||coalesce(particle,'')||following,
      'after',ltrim(preceding)||replacement||following) order by i) from snippets where i>p_offset and i<=p_offset+p_samples),'[]'::jsonb)
  from parts p;
$$;

create function public.mow_rename_plan(p_project uuid,p_scope text,p_documents uuid[],p_old text,p_new text,
    p_focus uuid default null,p_offset integer default 0,p_expected text default null,p_operation uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  owner uuid := auth.uid(); old_name text := normalize(btrim(p_old),NFC); new_name text := normalize(btrim(p_new),NFC);
  work_doc public.mow_documents; prior public.mow_rename_batches; changed_title record; changed_body record; target_count integer := 0;
  count_changes integer := 0; char_id uuid; snapshot text; items jsonb; snapshot_rows jsonb;
begin
  if owner is null or p_scope is null or p_scope not in ('current','selected','project') or p_offset is null or p_offset<0
    or old_name is null or new_name is null or old_name=new_name or char_length(old_name)>80 or char_length(new_name)>80
    or old_name !~ '^[[:alpha:]][[:alnum:] .’''·-]*$' or new_name !~ '^[[:alpha:]][[:alnum:] .’''·-]*$'
    or (p_scope='current' and coalesce(cardinality(p_documents),0)<>1)
    or (p_scope='selected' and coalesce(cardinality(p_documents),0)<1)
    or (p_operation is null) <> (p_expected is null) then raise exception 'MOW_INVALID' using errcode='22023'; end if;

  if p_operation is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner::text,5184));
    select * into prior from public.mow_rename_batches where id=p_operation and user_id=owner;
    if found then
      if prior.project_id<>p_project or prior.fingerprint<>p_expected then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;
      return jsonb_build_object('id',prior.id);
    end if;
    perform 1 from public.mow_projects where id=p_project and user_id=owner for update;
  else
    perform 1 from public.mow_projects where id=p_project and user_id=owner;
  end if;
  if not found then raise exception 'MOW_MISSING' using errcode='P0002'; end if;

  if p_operation is not null then
    perform 1 from public.mow_documents where project_id=p_project and user_id=owner and (p_scope='project' or id=any(p_documents)) order by id for update;
  end if;
  select count(*),coalesce(jsonb_agg(jsonb_build_array(id,version,public.mow_ai_hash(jsonb_build_array(title,body)::text)) order by id),'[]'::jsonb) into target_count,snapshot_rows
    from public.mow_documents where project_id=p_project and user_id=owner and (p_scope='project' or id=any(p_documents));
  if p_scope<>'project' and target_count<>cardinality(p_documents) then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;
  snapshot := public.mow_ai_hash(jsonb_build_array(p_project,p_scope,old_name,new_name,snapshot_rows)::text);
  if p_operation is not null and snapshot<>p_expected then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;

  if p_operation is null then
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'titleCount',t.hits,'bodyCount',b.hits,
        'titleExamples',t.examples,'bodyExamples',b.examples) order by d.created_at,d.id),'[]'::jsonb), coalesce(sum(t.hits+b.hits),0)
      into items,count_changes
      from public.mow_documents d
      cross join lateral public.mow_rename_text(d.title,old_name,new_name,0,case when p_focus is null or p_focus=d.id then 6 else 0 end) t
      cross join lateral public.mow_rename_text(d.body,old_name,new_name,p_offset,case when p_focus is null or p_focus=d.id then 6 else 0 end) b
      where d.project_id=p_project and d.user_id=owner and (p_scope='project' or d.id=any(p_documents))
        and (p_focus is null or d.id=p_focus);
    return jsonb_build_object('fingerprint',snapshot,'count',count_changes,'documents',items);
  end if;

  -- Store the original and apply only verified changes, within the same transaction.
  -- Any error also rolls back history, backups and queued AI jobs.
  select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'titleCount',t.hits,'bodyCount',b.hits)
    order by d.created_at,d.id),'[]'::jsonb) into items
    from public.mow_documents d cross join lateral public.mow_rename_text(d.title,old_name,new_name) t
    cross join lateral public.mow_rename_text(d.body,old_name,new_name) b
    where d.project_id=p_project and d.user_id=owner and (p_scope='project' or d.id=any(p_documents)) and t.hits+b.hits>0;
  if items='[]'::jsonb then raise exception 'MOW_INVALID' using errcode='22023'; end if;
  if p_scope='project' and not exists(select 1 from public.mow_characters where project_id=p_project and user_id=owner and lower(normalize(btrim(name),NFC))=lower(new_name)) then
    select id into char_id from public.mow_characters where project_id=p_project and user_id=owner and name=old_name for update;
  end if;
  insert into public.mow_rename_batches(id,project_id,old_name,new_name,scope,fingerprint,changes,character_id)
    values(p_operation,p_project,old_name,new_name,p_scope,snapshot,items,char_id);
  for work_doc in select * from public.mow_documents where user_id=owner and id in (select (item->>'id')::uuid from jsonb_array_elements(items) item) order by id loop
    select * into changed_title from public.mow_rename_text(work_doc.title,old_name,new_name);
    select * into changed_body from public.mow_rename_text(work_doc.body,old_name,new_name);
    if char_length(changed_title.rewritten)>200 or char_length(changed_body.rewritten)>1000000 then raise exception 'MOW_RENAME_LENGTH' using errcode='22023'; end if;
    insert into public.mow_rename_backups(batch_id,document_id,original_title,original_body,after_version,after_hash)
      values(p_operation,work_doc.id,work_doc.title,work_doc.body,work_doc.version+1,public.mow_ai_hash(jsonb_build_array(changed_title.rewritten,changed_body.rewritten)::text));
    update public.mow_documents set title=changed_title.rewritten,body=changed_body.rewritten,version=version+1,updated_at=now(),last_saved_at=now(),last_mutation_id=gen_random_uuid()
      where id=work_doc.id and user_id=owner;
  end loop;
  if char_id is not null then update public.mow_characters set name=new_name where id=char_id and user_id=owner; end if;
  return jsonb_build_object('id',p_operation);
end;
$$;

create function public.mow_rename_restore(p_id uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare owner uuid := auth.uid(); batch public.mow_rename_batches; n integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner::text,5184));
  select * into batch from public.mow_rename_batches where id=p_id and user_id=owner for update;
  if not found then raise exception 'MOW_MISSING' using errcode='P0002'; end if;
  if batch.restored_at is not null then return true; end if;
  perform 1 from public.mow_documents d join public.mow_rename_backups b on b.document_id=d.id and b.user_id=d.user_id
    where b.batch_id=p_id and d.user_id=owner order by d.id for update of d;
  select count(*) into n from public.mow_rename_backups b join public.mow_documents d on b.document_id=d.id and b.user_id=d.user_id
    where b.batch_id=p_id and d.user_id=owner and d.project_id=batch.project_id and d.version=b.after_version
      and public.mow_ai_hash(jsonb_build_array(d.title,d.body)::text)=b.after_hash;
  if n=0 or n<>jsonb_array_length(batch.changes) then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;
  if batch.character_id is not null then
    update public.mow_characters set name=batch.old_name where id=batch.character_id and user_id=owner and project_id=batch.project_id and name=batch.new_name;
    if not found then raise exception 'MOW_CONFLICT' using errcode='40001'; end if;
  end if;
  update public.mow_documents d set title=b.original_title,body=b.original_body,version=d.version+1,updated_at=now(),last_saved_at=now(),last_mutation_id=gen_random_uuid()
    from public.mow_rename_backups b where b.batch_id=p_id and b.user_id=owner and b.document_id=d.id and d.user_id=owner;
  update public.mow_rename_batches set restored_at=now() where id=p_id and user_id=owner;
  return true;
end;
$$;

create function public.mow_rename_history(p_project uuid) returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'oldName',old_name,'newName',new_name,'scope',scope,'changedAt',changed_at,'restoredAt',restored_at,'changes',changes)
    order by changed_at desc),'[]'::jsonb) from public.mow_rename_batches where user_id=auth.uid() and project_id=p_project;
$$;

revoke all on function public.mow_rename_text(text,text,text,integer,integer),public.mow_rename_plan(uuid,text,uuid[],text,text,uuid,integer,text,uuid),public.mow_rename_restore(uuid),public.mow_rename_history(uuid) from public,anon,authenticated;
grant execute on function public.mow_rename_text(text,text,text,integer,integer),public.mow_rename_plan(uuid,text,uuid[],text,text,uuid,integer,text,uuid),public.mow_rename_restore(uuid),public.mow_rename_history(uuid) to authenticated;
