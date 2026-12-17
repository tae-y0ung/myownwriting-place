create table public.mow_storyboards (
  user_id uuid not null default auth.uid(),
  document_id uuid not null,
  body text not null check (char_length(body) <= 20000),
  version integer not null default 1 check (version > 0),
  primary key (user_id, document_id),
  foreign key (user_id, document_id) references public.mow_documents (user_id, id) on delete cascade
);

alter table public.mow_storyboards enable row level security;
revoke all on public.mow_storyboards from public, anon, authenticated;
grant select, insert, update on public.mow_storyboards to authenticated;
create policy mow_owner on public.mow_storyboards for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function public.mow_storyboard(p_id uuid, p_body text default null, p_version integer default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  note public.mow_storyboards;
begin
  if not exists (select 1 from public.mow_documents where user_id = owner_id and id = p_id) then
    raise exception 'MOW_MISSING' using errcode = 'P0002';
  end if;
  if p_body is null then
    select * into note from public.mow_storyboards where user_id = owner_id and document_id = p_id;
    return jsonb_build_object('body', coalesce(note.body, ''), 'version', coalesce(note.version, 0));
  end if;

  if p_version = 0 then
    insert into public.mow_storyboards (user_id, document_id, body) values (owner_id, p_id, p_body)
      on conflict (user_id, document_id) do nothing returning * into note;
  else
    update public.mow_storyboards set body = p_body, version = version + 1
      where user_id = owner_id and document_id = p_id and version = p_version returning * into note;
  end if;
  if not found then raise exception 'MOW_CONFLICT' using errcode = '40001'; end if;
  return jsonb_build_object('body', note.body, 'version', note.version);
end $$;

revoke all on function public.mow_storyboard(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.mow_storyboard(uuid, text, integer) to authenticated;
