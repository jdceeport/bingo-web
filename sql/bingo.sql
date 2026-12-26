-- 🎵 Bingo musical: tablas y funciones (proyecto «mis-tareas»)
-- Las tablas están cerradas a todos: solo se entra por estas funciones.
--   · Dirigir (listas, partidas): hace falta ser de la familia (mt_es_familia()).
--   · Jugar: sin cuenta, con el código de la partida; después, con la clave secreta que recibe cada jugador.
-- A un jugador nunca se le dice qué canciones han sonado hasta que acaba la partida.

create table public.bingo_listas (
  id text primary key default 'b' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  nombre text not null check (length(nombre) between 1 and 80),
  spotify text not null default '' check (spotify = '' or spotify ~ '^https://(open\.spotify\.com|spotify\.link)/[^\s"<>]*$'),
  canciones jsonb not null default '[]' check (jsonb_typeof(canciones) = 'array'),
  creada timestamptz not null default now(),
  actualizada timestamptz not null default now()
);

create table public.bingo_partidas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  lista text, nombre_lista text not null, spotify text not null default '',
  canciones jsonb not null,                       -- foto fija de la lista: cambiarla no afecta a una partida empezada
  estado text not null default 'espera' check (estado in ('espera', 'jugando', 'fin')),
  ronda int not null default 1,
  sonadas int[] not null default '{}',            -- posiciones en «canciones», en el orden en que han sonado
  linea jsonb, bingo jsonb,                       -- {n: canciones que habían sonado, ganadores: [nombres]}
  dirige uuid, creada timestamptz not null default now(), actualizada timestamptz not null default now()
);

create table public.bingo_jugadores (
  id uuid primary key default gen_random_uuid(),
  partida uuid not null references public.bingo_partidas(id) on delete cascade,
  clave uuid not null unique default gen_random_uuid(),   -- secreta: solo la tiene su móvil
  nombre text not null check (length(nombre) between 1 and 20),
  carton int[],                                   -- 16 posiciones de «canciones»
  fallo_en int,                                   -- cantó mal con estas canciones sonadas: espera a la siguiente
  falsas int not null default 0,
  visto timestamptz not null default now(), creado timestamptz not null default now()
);
create unique index bingo_jugadores_nombre on public.bingo_jugadores (partida, lower(nombre));

alter table public.bingo_listas enable row level security;
alter table public.bingo_partidas enable row level security;
alter table public.bingo_jugadores enable row level security;
revoke all on public.bingo_listas, public.bingo_partidas, public.bingo_jugadores from public, anon, authenticated;
grant select on public.bingo_listas to service_role;   -- las listas entran en la copia nocturna; las partidas no hace falta

-- ---------- Ayudas internas ----------
create function public.bingo_solo_familia() returns void language plpgsql stable set search_path = public as $$
begin if not public.mt_es_familia() then raise exception 'Solo la familia puede dirigir una partida' using errcode = '42501'; end if; end $$;

create function public.bingo_limpia(p jsonb) returns jsonb language plpgsql immutable set search_path = public as $$
declare r jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'La lista no es válida'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('t', t, 'a', a) order by o), '[]') into r from (
    select distinct on (lower(t), lower(a)) t, a, o from (
      select left(trim(coalesce(x.v->>'t', '')), 120) t, left(trim(coalesce(x.v->>'a', '')), 120) a, x.o
      from jsonb_array_elements(p) with ordinality x(v, o)) y
    where t <> '' order by lower(t), lower(a), o) z;
  if jsonb_array_length(r) > 200 then raise exception 'Como mucho, 200 canciones por lista'; end if;
  return r;
end $$;

create function public.bingo_ver_(p_id uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'codigo', g.codigo, 'lista', g.lista, 'nombre_lista', g.nombre_lista, 'spotify', g.spotify,
    'canciones', g.canciones, 'estado', g.estado, 'ronda', g.ronda, 'sonadas', to_jsonb(g.sonadas), 'linea', g.linea, 'bingo', g.bingo,
    'jugadores', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'nombre', j.nombre, 'falsas', j.falsas,
        'conectado', j.visto > now() - interval '45 seconds',
        'faltan', case when j.carton is null then null else 16 - (select count(*) from unnest(j.carton) c where c = any(g.sonadas)) end) order by j.creado)
      from bingo_jugadores j where j.partida = g.id), '[]'))
  from bingo_partidas g where g.id = p_id $$;

-- ---------- Listas de canciones (familia) ----------
create function public.bingo_listas_ver() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform bingo_solo_familia();
  return jsonb_build_object(
    'listas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'spotify', spotify, 'canciones', canciones) order by actualizada desc) from bingo_listas), '[]'),
    'partidas', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'codigo', g.codigo, 'nombre_lista', g.nombre_lista, 'estado', g.estado,
        'jugadores', (select count(*) from bingo_jugadores j where j.partida = g.id)) order by g.actualizada desc)
      from bingo_partidas g where g.estado <> 'fin' and g.actualizada > now() - interval '12 hours'), '[]'));
end $$;

create function public.bingo_lista_guardar(p_id text, p_nombre text, p_spotify text, p_canciones jsonb) returns text language plpgsql security definer set search_path = public as $$
declare v text; c jsonb;
begin
  perform bingo_solo_familia();
  c := bingo_limpia(p_canciones);
  if trim(coalesce(p_nombre, '')) = '' then raise exception 'Ponle un nombre a la lista'; end if;
  if trim(coalesce(p_spotify, '')) <> '' and trim(p_spotify) !~ '^https://(open\.spotify\.com|spotify\.link)/[^\s"<>]*$' then raise exception 'El enlace no parece de Spotify'; end if;
  if p_id is null then
    insert into bingo_listas (nombre, spotify, canciones) values (left(trim(p_nombre), 80), trim(coalesce(p_spotify, '')), c) returning id into v;
  else
    update bingo_listas set nombre = left(trim(p_nombre), 80), spotify = trim(coalesce(p_spotify, '')), canciones = c, actualizada = now() where id = p_id returning id into v;
    if v is null then raise exception 'Esa lista ya no existe'; end if;
  end if;
  return v;
end $$;

create function public.bingo_lista_borrar(p_id text) returns void language plpgsql security definer set search_path = public as $$
begin perform bingo_solo_familia(); delete from bingo_listas where id = p_id; end $$;

-- ---------- Dirigir (familia) ----------
create function public.bingo_crear(p_lista text) returns jsonb language plpgsql security definer set search_path = public as $$
declare l bingo_listas; v uuid; cod text; abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  perform bingo_solo_familia();
  select * into l from bingo_listas where id = p_lista;
  if not found then raise exception 'Esa lista ya no existe'; end if;
  if jsonb_array_length(l.canciones) < 20 then raise exception 'La lista necesita al menos 20 canciones'; end if;
  delete from bingo_partidas where actualizada < now() - interval '3 days';
  loop
    select string_agg(substr(abc, 1 + floor(random() * 32)::int, 1), '') into cod from generate_series(1, 5);
    exit when not exists (select 1 from bingo_partidas where codigo = cod);
  end loop;
  insert into bingo_partidas (codigo, lista, nombre_lista, spotify, canciones, dirige) values (cod, l.id, l.nombre, l.spotify, l.canciones, auth.uid()) returning id into v;
  return bingo_ver_(v);
end $$;

create function public.bingo_dirige(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform bingo_solo_familia(); return bingo_ver_(p_id); end $$;

create function public.bingo_empezar(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare g bingo_partidas; j record; n int; c int[]; ya text[] := '{}'; k text;
begin
  perform bingo_solo_familia();
  select * into g from bingo_partidas where id = p_id for update;
  if not found then raise exception 'Esa partida ya no existe'; end if;
  if g.estado <> 'espera' then return bingo_ver_(p_id); end if;
  select count(*) into n from bingo_jugadores where partida = p_id;
  if n < 2 then raise exception 'Hacen falta al menos 2 jugadores'; end if;
  for j in select id from bingo_jugadores where partida = p_id loop
    loop  -- que no haya dos cartones con las mismas 16 canciones
      select array_agg(x) into c from (select x from generate_series(0, jsonb_array_length(g.canciones) - 1) x order by random() limit 16) s;
      select string_agg(x::text, ',' order by x) into k from unnest(c) x;
      exit when not k = any(ya);
    end loop;
    ya := ya || k;
    update bingo_jugadores set carton = c, fallo_en = null, falsas = 0 where id = j.id;
  end loop;
  update bingo_partidas set estado = 'jugando', sonadas = '{}', linea = null, bingo = null, actualizada = now() where id = p_id;
  return bingo_ver_(p_id);
end $$;

create function public.bingo_suena(p_id uuid, p_cancion int, p_si boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare g bingo_partidas;
begin
  perform bingo_solo_familia();
  select * into g from bingo_partidas where id = p_id for update;
  if not found then raise exception 'Esa partida ya no existe'; end if;
  if g.estado <> 'jugando' then raise exception 'La partida no está en marcha'; end if;
  if p_cancion is null or p_cancion < 0 or p_cancion >= jsonb_array_length(g.canciones) then raise exception 'Esa canción no está en la lista'; end if;
  if p_si and not p_cancion = any(g.sonadas) then
    if g.bingo is not null then raise exception 'Ya hay bingo: termina la partida'; end if;
    update bingo_partidas set sonadas = sonadas || p_cancion, actualizada = now() where id = p_id;
  elsif not p_si and p_cancion = any(g.sonadas) then
    -- quitar una canción solo tiene sentido si no se ha dado ya un premio con ella
    if g.bingo is not null or (g.linea is not null and array_position(g.sonadas, p_cancion) <= (g.linea->>'n')::int) then
      raise exception 'Ya se ha dado un premio con esa canción'; end if;
    update bingo_partidas set sonadas = array_remove(sonadas, p_cancion), actualizada = now() where id = p_id;
    update bingo_jugadores set fallo_en = null where partida = p_id;
  end if;
  return bingo_ver_(p_id);
end $$;

create function public.bingo_quitar_jugador(p_id uuid, p_jugador uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin perform bingo_solo_familia(); delete from bingo_jugadores where id = p_jugador and partida = p_id; return bingo_ver_(p_id); end $$;

create function public.bingo_terminar(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin perform bingo_solo_familia(); update bingo_partidas set estado = 'fin', actualizada = now() where id = p_id; return bingo_ver_(p_id); end $$;

create function public.bingo_otra(p_id uuid, p_lista text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare l bingo_listas;
begin
  perform bingo_solo_familia();
  perform 1 from bingo_partidas where id = p_id for update;
  if not found then raise exception 'Esa partida ya no existe'; end if;
  if p_lista is not null then
    select * into l from bingo_listas where id = p_lista;
    if not found then raise exception 'Esa lista ya no existe'; end if;
    if jsonb_array_length(l.canciones) < 20 then raise exception 'La lista necesita al menos 20 canciones'; end if;
    update bingo_partidas set lista = l.id, nombre_lista = l.nombre, spotify = l.spotify, canciones = l.canciones where id = p_id;
  end if;
  update bingo_partidas set estado = 'espera', ronda = ronda + 1, sonadas = '{}', linea = null, bingo = null, actualizada = now() where id = p_id;
  update bingo_jugadores set carton = null, fallo_en = null, falsas = 0 where partida = p_id;
  return bingo_ver_(p_id);
end $$;

-- ---------- Jugar (sin cuenta) ----------
create function public.bingo_entrar(p_codigo text, p_nombre text) returns jsonb language plpgsql security definer set search_path = public as $$
declare g bingo_partidas; v uuid; nom text := left(trim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g')), 20);
begin
  select * into g from bingo_partidas where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'No hay ninguna partida con ese código'; end if;
  if nom = '' then raise exception 'Escribe tu nombre'; end if;
  if g.estado <> 'espera' then raise exception 'La partida ya ha empezado. Podrás entrar en la siguiente'; end if;
  if (select count(*) from bingo_jugadores where partida = g.id) >= 10 then raise exception 'La partida está completa: ya sois 10'; end if;
  if exists (select 1 from bingo_jugadores where partida = g.id and lower(nombre) = lower(nom)) then raise exception 'Ya hay alguien con ese nombre. Pon otro'; end if;
  insert into bingo_jugadores (partida, nombre) values (g.id, nom) returning clave into v;
  update bingo_partidas set actualizada = now() where id = g.id;
  return jsonb_build_object('clave', v, 'codigo', g.codigo);
end $$;

create function public.bingo_mio(p_clave uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare j bingo_jugadores; g bingo_partidas; r jsonb;
begin
  select * into j from bingo_jugadores where clave = p_clave;
  if not found then return null; end if;
  select * into g from bingo_partidas where id = j.partida;
  if j.visto < now() - interval '15 seconds' then update bingo_jugadores set visto = now() where id = j.id; end if;
  r := jsonb_build_object('partida', g.id, 'codigo', g.codigo, 'estado', g.estado, 'ronda', g.ronda, 'nombre', j.nombre, 'nombre_lista', g.nombre_lista,
    'n', cardinality(g.sonadas), 'total', jsonb_array_length(g.canciones), 'linea', g.linea, 'bingo', g.bingo,
    'espera', g.estado = 'jugando' and j.fallo_en is not null and j.fallo_en = cardinality(g.sonadas),
    'jugadores', (select jsonb_agg(nombre order by creado) from bingo_jugadores where partida = g.id));
  if g.estado <> 'espera' and j.carton is not null then
    r := r || jsonb_build_object('carton', (select jsonb_agg(g.canciones -> c order by o) from unnest(j.carton) with ordinality x(c, o)));
  end if;
  if g.estado = 'fin' then   -- ahora sí se puede contar todo
    r := r || jsonb_build_object('sonaron', (select coalesce(jsonb_agg(o - 1 order by o), '[]') from unnest(j.carton) with ordinality x(c, o) where c = any(g.sonadas)),
      'orden', (select coalesce(jsonb_agg(g.canciones -> c order by o), '[]') from unnest(g.sonadas) with ordinality x(c, o)));
  end if;
  return r;
end $$;

-- p_marcas: casillas marcadas (0 a 15). Solo se dice si está bien o no, sin pistas de qué falla.
create function public.bingo_canta(p_clave uuid, p_tipo text, p_marcas int[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare j bingo_jugadores; g bingo_partidas; n int; bien int[]; vale boolean := false; premio jsonb; l int[];
  lineas int[][] := array[[0,1,2,3],[4,5,6,7],[8,9,10,11],[12,13,14,15],[0,4,8,12],[1,5,9,13],[2,6,10,14],[3,7,11,15],[0,5,10,15],[3,6,9,12]];
begin
  if p_tipo not in ('linea', 'bingo') then raise exception 'No sé qué has cantado'; end if;
  select g1.* into g from bingo_partidas g1 join bingo_jugadores j1 on j1.partida = g1.id where j1.clave = p_clave for update of g1;
  if not found then raise exception 'Ya no estás en esta partida'; end if;
  select * into j from bingo_jugadores where clave = p_clave;
  if g.estado <> 'jugando' then return jsonb_build_object('ok', false, 'motivo', 'parada'); end if;
  n := cardinality(g.sonadas);
  premio := case p_tipo when 'linea' then g.linea else g.bingo end;
  if premio is not null and premio->'ganadores' ? j.nombre then return jsonb_build_object('ok', true); end if;
  if premio is not null and (premio->>'n')::int <> n then return jsonb_build_object('ok', false, 'motivo', 'tarde'); end if;   -- con la misma canción, empate
  if j.fallo_en = n then return jsonb_build_object('ok', false, 'motivo', 'espera'); end if;
  select coalesce(array_agg(o::int - 1), '{}') into bien from unnest(j.carton) with ordinality x(c, o) where c = any(g.sonadas) and o::int - 1 = any(p_marcas);
  if p_tipo = 'bingo' then vale := cardinality(bien) = 16;
  else foreach l slice 1 in array lineas loop vale := vale or l <@ bien; end loop; end if;
  if not vale then
    update bingo_jugadores set fallo_en = n, falsas = falsas + 1 where id = j.id;
    update bingo_partidas set actualizada = now() where id = g.id;
    return jsonb_build_object('ok', false, 'motivo', 'mal');
  end if;
  premio := case when premio is null then jsonb_build_object('n', n, 'ganadores', jsonb_build_array(j.nombre))
                 else jsonb_set(premio, '{ganadores}', premio->'ganadores' || to_jsonb(j.nombre)) end;
  if p_tipo = 'linea' then update bingo_partidas set linea = premio, actualizada = now() where id = g.id;
  else update bingo_partidas set bingo = premio, actualizada = now() where id = g.id; end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.bingo_salir(p_clave uuid) returns void language sql security definer set search_path = public as $$
  delete from bingo_jugadores where clave = p_clave $$;

-- ---------- Quién puede llamar a qué ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure s, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'bingo\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.s);
    if f.n in ('bingo_entrar', 'bingo_mio', 'bingo_canta', 'bingo_salir') then execute format('grant execute on function %s to anon, authenticated', f.s);
    elsif f.n not in ('bingo_solo_familia', 'bingo_limpia', 'bingo_ver_') then execute format('grant execute on function %s to authenticated', f.s); end if;
  end loop;
end $$;
