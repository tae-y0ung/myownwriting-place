alter table public.mow_characters add constraint mow_character_owner_key unique (user_id, id);

create table public.mow_workspace_notes (
  user_id uuid not null default auth.uid(),
  kind text not null check (kind in ('project', 'character')),
  target_id uuid not null,
  project_id uuid generated always as (case when kind = 'project' then target_id end) stored,
  character_id uuid generated always as (case when kind = 'character' then target_id end) stored,
  body text not null check (char_length(body) <= 20000),
  version integer not null default 1 check (version > 0),
  primary key (user_id, kind, target_id),
  foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade,
  foreign key (user_id, character_id) references public.mow_characters (user_id, id) on delete cascade
);
create index mow_workspace_notes_project_fk on public.mow_workspace_notes (user_id, project_id) where project_id is not null;
create index mow_workspace_notes_character_fk on public.mow_workspace_notes (user_id, character_id) where character_id is not null;

create table public.mow_hidden_suggestions (
  user_id uuid not null default auth.uid(),
  project_id uuid not null,
  name_key text not null check (char_length(name_key) between 1 and 160 and name_key = normalize(btrim(name_key), NFC)),
  primary key (user_id, project_id, name_key),
  foreign key (user_id, project_id) references public.mow_projects (user_id, id) on delete cascade
);
alter table public.mow_workspace_notes enable row level security;
alter table public.mow_hidden_suggestions enable row level security;
revoke all on public.mow_workspace_notes, public.mow_hidden_suggestions from public, anon, authenticated;
grant select, insert, update on public.mow_workspace_notes to authenticated;
grant select, insert, delete on public.mow_hidden_suggestions to authenticated;
create policy mow_owner on public.mow_workspace_notes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mow_owner on public.mow_hidden_suggestions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function public.mow_workspace_note(p_kind text, p_id uuid, p_body text default null, p_version integer default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  item public.mow_workspace_notes;
begin
  if not coalesce((p_kind = 'project' and exists (select 1 from public.mow_projects where user_id = owner_id and id = p_id))
    or (p_kind = 'character' and exists (select 1 from public.mow_characters where user_id = owner_id and id = p_id)), false) then
    raise exception 'MOW_MISSING' using errcode = 'P0002';
  end if;
  if p_body is null then
    select * into item from public.mow_workspace_notes where user_id = owner_id and kind = p_kind and target_id = p_id;
    return jsonb_build_object('body', coalesce(item.body, ''), 'version', coalesce(item.version, 0));
  end if;
  if p_version = 0 then
    insert into public.mow_workspace_notes (user_id, kind, target_id, body) values (owner_id, p_kind, p_id, p_body)
      on conflict (user_id, kind, target_id) do nothing returning * into item;
  else
    update public.mow_workspace_notes set body = p_body, version = version + 1
      where user_id = owner_id and kind = p_kind and target_id = p_id and version = p_version returning * into item;
  end if;
  if not found then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
  return jsonb_build_object('body', item.body, 'version', item.version);
end $$;

create function public.mow_suggestions(p_project uuid, p_name text default null, p_hidden boolean default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if not exists (select 1 from public.mow_projects where user_id = owner_id and id = p_project) then
    raise exception 'MOW_MISSING' using errcode = 'P0002';
  end if;
  if p_name is not null and p_hidden is not null then
    if p_hidden then
      insert into public.mow_hidden_suggestions (user_id, project_id, name_key) values (owner_id, p_project, p_name) on conflict do nothing;
    else
      delete from public.mow_hidden_suggestions where user_id = owner_id and project_id = p_project and name_key = p_name;
    end if;
  end if;
  return (select coalesce(jsonb_agg(name_key order by name_key), '[]'::jsonb) from public.mow_hidden_suggestions where user_id = owner_id and project_id = p_project);
end $$;

revoke all on function public.mow_workspace_note(text, uuid, text, integer), public.mow_suggestions(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.mow_workspace_note(text, uuid, text, integer), public.mow_suggestions(uuid, text, boolean) to authenticated;
