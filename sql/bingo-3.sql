-- 🎵 Bingo musical, tercer cambio (va después de bingo-2.sql): cada canción puede llevar su vídeo de YouTube («y», 11 caracteres)
-- y el segundo donde empieza el estribillo («s»). Van dentro de «canciones», así que no hay tablas ni columnas nuevas.

create or replace function public.bingo_limpia(p jsonb) returns jsonb language plpgsql immutable set search_path = public as $$
declare r jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'La lista no es válida'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('t', t, 'a', a) || case when y ~ '^[A-Za-z0-9_-]{11}$'
      then jsonb_build_object('y', y, 's', case when s ~ '^\d{1,4}$' then s::int else 0 end) else '{}' end order by o), '[]') into r from (
    select distinct on (lower(t), lower(a)) t, a, y, s, o from (
      select left(trim(coalesce(x.v->>'t', '')), 120) t, left(trim(coalesce(x.v->>'a', '')), 120) a, coalesce(x.v->>'y', '') y, coalesce(x.v->>'s', '') s, x.o
      from jsonb_array_elements(p) with ordinality x(v, o)) z0
    where t <> '' order by lower(t), lower(a), o) z;
  if jsonb_array_length(r) > 200 then raise exception 'Como mucho, 200 canciones por lista'; end if;
  return r;
end $$;

-- Corrige el segundo de inicio mientras se juega: en la partida y en su lista, para la próxima vez
create function public.bingo_inicio(p_id uuid, p_cancion int, p_s int) returns void language plpgsql security definer set search_path = public as $$
declare g bingo_partidas; c jsonb;
begin
  perform bingo_solo_familia();
  select * into g from bingo_partidas where id = p_id for update;
  if not found then raise exception 'Esa partida ya no existe'; end if;
  c := case when p_cancion >= 0 then g.canciones -> p_cancion end;
  if c is null or not c ? 'y' then raise exception 'Esa canción no tiene vídeo'; end if;
  if p_s is null or p_s < 0 or p_s > 3600 then raise exception 'Ese segundo no vale'; end if;
  update bingo_partidas set canciones = jsonb_set(canciones, array[p_cancion::text, 's'], to_jsonb(p_s)) where id = p_id;
  -- en la lista, solo si sigue siendo el mismo vídeo
  update bingo_listas set canciones = (select jsonb_agg(case when v->>'t' = c->>'t' and v->>'a' = c->>'a' and v->>'y' = c->>'y' then v || jsonb_build_object('s', p_s) else v end order by o)
    from jsonb_array_elements(canciones) with ordinality x(v, o)) where id = g.lista and jsonb_array_length(canciones) > 0;
end $$;

revoke all on function public.bingo_inicio(uuid, int, int) from public, anon, authenticated, service_role;
grant execute on function public.bingo_inicio(uuid, int, int) to authenticated;
