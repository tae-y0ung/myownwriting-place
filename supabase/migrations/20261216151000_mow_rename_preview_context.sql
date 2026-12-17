-- Compute each excerpt from the original and fully changed text, so multiple
-- names in one sentence never produce a misleading half-changed preview.
create or replace function public.mow_rename_text(p_text text,p_old text,p_new text,p_offset integer default 0,p_samples integer default 0)
returns table(rewritten text,hits integer,examples jsonb) language sql immutable set search_path='' as $$
  with pattern as (
    select '(?<![[:alnum:]_])' || replace(p_old,'.',chr(92)||'.') ||
      '(에게서는|에게서|에게|한테서는|한테서|한테|께서|께|으로부터|로부터|으로는|로는|으로도|로도|으로서|로서|으로써|로써|으로|로|하고|까지|부터|처럼|보다|만큼|조차|마저|이랑|랑|이나|나|이며|며|은|는|이|가|을|를|과|와|의|도|만|에)?(?![[:alnum:]_])' as re,
      case when ascii(right(nullif(p_new,''),1)) between 44032 and 55203 then mod(ascii(right(p_new,1))-44032,28) else null end as tail
    where char_length(p_old)<=80 and p_old ~ '^[[:alpha:]][[:alnum:] .’''·-]*$'
  ), parts as materialized (
    select regexp_split_to_array(p_text,re,'') as gaps,tail from pattern
  ), matches as (
    select ordinal::integer as i, m[1] as particle from pattern, lateral regexp_matches(p_text,re,'g') with ordinality as r(m,ordinal)
  ), replacements as materialized (
    select m.i,p.gaps[m.i] as gap,p_old||coalesce(m.particle,'') as original,
      p_new||coalesce(case when p.tail is null or pair.ends is null then m.particle
        when p.tail=0 or (p.tail=8 and left(pair.opens,1)='로') then pair.opens else pair.ends end,'') as replacement
    from matches m cross join parts p
    left join lateral (select v.ends,v.opens from (values ('이','가'),('은','는'),('을','를'),('과','와'),('이랑','랑'),('이나','나'),('이며','며'),
      ('으로','로'),('으로는','로는'),('으로도','로도'),('으로부터','로부터'),('으로서','로서'),('으로써','로써')) v(ends,opens)
      where m.particle in (v.ends,v.opens)) pair on true
  ), result as materialized (
    select coalesce((select string_agg(gap||replacement,'' order by i) from replacements),'')||p.gaps[cardinality(p.gaps)] as value,
      cardinality(p.gaps)-1 as count from parts p
  ), positions as (
    select i,original,replacement,
      (sum(char_length(gap)+char_length(original)) over (order by i)-char_length(original))::integer as old_pos,
      (sum(char_length(gap)+char_length(replacement)) over (order by i)-char_length(replacement))::integer as new_pos
    from replacements where p_samples>0
  ), excerpts as (
    select i,
      case when char_length(p_text)<=200 then p_text else
        ltrim(regexp_replace(substring(p_text from greatest(1,old_pos-139) for least(old_pos,140)),E'^.*[.!?。！？\\n\\r]','')) || original ||
        coalesce(substring(substring(p_text from old_pos+char_length(original)+1 for 140) from E'^[^.!?。！？\\n\\r]*[.!?。！？]?'),'') end as before,
      case when char_length(result.value)<=200 then result.value else
        ltrim(regexp_replace(substring(result.value from greatest(1,new_pos-139) for least(new_pos,140)),E'^.*[.!?。！？\\n\\r]','')) || replacement ||
        coalesce(substring(substring(result.value from new_pos+char_length(replacement)+1 for 140) from E'^[^.!?。！？\\n\\r]*[.!?。！？]?'),'') end as after
    from positions cross join result where i>p_offset and i<=p_offset+p_samples
  ) select value,count,coalesce((select jsonb_agg(jsonb_build_object('before',before,'after',after) order by i) from excerpts),'[]'::jsonb) from result;
$$;
