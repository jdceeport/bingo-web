-- 🎵 Bingo musical, segundo cambio (va después de bingo.sql): cantar línea o bingo ya no depende de que
-- quien dirige haya apuntado todas las canciones.
--   · Si todas las canciones cantadas están apuntadas, el premio se da solo, como antes.
--   · Si falta alguna por apuntar, el canto queda pendiente («cantos»), se enteran todos y quien dirige dice si vale.
--   · Tras una falsa alarma se espera a la siguiente canción o 30 segundos (antes, sin canciones apuntadas, era para siempre).
--   · El empate vale con la misma canción y durante 2 minutos.

alter table public.bingo_partidas add column cantos jsonb not null default '[]';   -- pendientes: [{j: jugador, tipo, c: [canciones]}]
alter table public.bingo_jugadores add column fallo_cuando timestamptz;

-- ---------- Ayudas internas ----------
create function public.bingo_abierto_(premio jsonb, n int) returns boolean language sql stable set search_path = public as $$
  select premio is null or ((premio->>'n')::int = n and coalesce((premio->>'en')::timestamptz, now()) > now() - interval '2 minutes') $$;

-- Apunta el premio. p_aojo: lo ha dado por bueno quien dirige, así que el número de canciones apuntadas no es el real
create function public.bingo_premia_(p_id uuid, p_nombre text, p_tipo text, p_aojo boolean) returns void language plpgsql set search_path = public as $$
declare g bingo_partidas; premio jsonb;
begin
  select * into g from bingo_partidas where id = p_id;
  premio := case p_tipo when 'linea' then g.linea else g.bingo end;
  if premio is null then premio := jsonb_build_object('n', cardinality(g.sonadas), 'ganadores', jsonb_build_array(p_nombre), 'en', now(), 'aojo', p_aojo);
  elsif not premio->'ganadores' ? p_nombre then
    premio := premio || jsonb_build_object('ganadores', premio->'ganadores' || to_jsonb(p_nombre), 'aojo', p_aojo or coalesce((premio->>'aojo')::boolean, false));
    if p_aojo then premio := premio || jsonb_build_object('n', cardinality(g.sonadas)); end if;
  end if;
  if p_tipo = 'linea' then update bingo_partidas set linea = premio, actualizada = now() where id = p_id;
  else update bingo_partidas set bingo = premio, actualizada = now() where id = p_id; end if;
end $$;

-- Da los cantos pendientes a los que ya no les falta ninguna canción por apuntar
create function public.bingo_repasa_(p_id uuid, p_aojo boolean) returns void language plpgsql set search_path = public as $$
declare k record;
begin
  for k in select x.v, x.v->>'tipo' tipo, j.nombre from bingo_partidas g, jsonb_array_elements(g.cantos) with ordinality x(v, o), bingo_jugadores j
    where g.id = p_id and j.partida = g.id and j.id = (x.v->>'j')::uuid and to_jsonb(g.sonadas) @> (x.v->'c') order by x.o loop
    perform bingo_premia_(p_id, k.nombre, k.tipo, p_aojo);
    update bingo_partidas set cantos = (select coalesce(jsonb_agg(v order by o), '[]') from jsonb_array_elements(cantos) with ordinality y(v, o) where v <> k.v) where id = p_id;
  end loop;
end $$;

create or replace function public.bingo_ver_(p_id uuid) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'codigo', g.codigo, 'lista', g.lista, 'nombre_lista', g.nombre_lista, 'spotify', g.spotify,
    'canciones', g.canciones, 'estado', g.estado, 'ronda', g.ronda, 'sonadas', to_jsonb(g.sonadas), 'linea', g.linea, 'bingo', g.bingo,
    'cantos', coalesce((select jsonb_agg(jsonb_build_object('j', j.id, 'nombre', j.nombre, 'tipo', x.v->>'tipo', 'c', x.v->'c') order by x.o)
      from jsonb_array_elements(g.cantos) with ordinality x(v, o) join bingo_jugadores j on j.id = (x.v->>'j')::uuid where g.estado = 'jugando'), '[]'),
    'jugadores', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'nombre', j.nombre, 'falsas', j.falsas,
        'conectado', j.visto > now() - interval '45 seconds',
        'faltan', case when j.carton is null then null else 16 - (select count(*) from unnest(j.carton) c where c = any(g.sonadas)) end) order by j.creado)
      from bingo_jugadores j where j.partida = g.id), '[]'))
  from bingo_partidas g where g.id = p_id $$;

-- ---------- Dirigir (familia) ----------
create or replace function public.bingo_suena(p_id uuid, p_cancion int, p_si boolean) returns jsonb language plpgsql security definer set search_path = public as $$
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
    perform bingo_repasa_(p_id, false);   -- era justo la que faltaba para un canto pendiente
  elsif not p_si and p_cancion = any(g.sonadas) then
    -- quitar una canción solo tiene sentido si no se ha dado ya un premio con ella
    if g.bingo is not null or (g.linea is not null and array_position(g.sonadas, p_cancion) <= (g.linea->>'n')::int) then
      raise exception 'Ya se ha dado un premio con esa canción'; end if;
    update bingo_partidas set sonadas = array_remove(sonadas, p_cancion), actualizada = now() where id = p_id;
    update bingo_jugadores set fallo_en = null where partida = p_id;
  end if;
  return bingo_ver_(p_id);
end $$;

-- Quien dirige dice si vale un canto pendiente. Si vale, sus canciones quedan apuntadas
create function public.bingo_comprueba(p_id uuid, p_jugador uuid, p_tipo text, p_vale boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare g bingo_partidas; k jsonb;
begin
  perform bingo_solo_familia();
  select * into g from bingo_partidas where id = p_id for update;
  if not found then raise exception 'Esa partida ya no existe'; end if;
  select v into k from jsonb_array_elements(g.cantos) v where v->>'j' = p_jugador::text and v->>'tipo' = p_tipo limit 1;
  if k is null or g.estado <> 'jugando' then return bingo_ver_(p_id); end if;   -- ya estaba resuelto
  if p_vale then
    update bingo_partidas set sonadas = sonadas || (select coalesce(array_agg(c::int order by o), '{}') from jsonb_array_elements_text(k->'c') with ordinality x(c, o) where not c::int = any(sonadas)) where id = p_id;
    perform bingo_repasa_(p_id, true);
  else
    update bingo_partidas set cantos = (select coalesce(jsonb_agg(v order by o), '[]') from jsonb_array_elements(cantos) with ordinality y(v, o) where v <> k), actualizada = now() where id = p_id;
    update bingo_jugadores set fallo_en = cardinality(g.sonadas), fallo_cuando = now(), falsas = falsas + 1 where id = p_jugador;
  end if;
  return bingo_ver_(p_id);
end $$;

create or replace function public.bingo_otra(p_id uuid, p_lista text default null) returns jsonb language plpgsql security definer set search_path = public as $$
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
  update bingo_partidas set estado = 'espera', ronda = ronda + 1, sonadas = '{}', linea = null, bingo = null, cantos = '[]', actualizada = now() where id = p_id;
  update bingo_jugadores set carton = null, fallo_en = null, falsas = 0 where partida = p_id;
  return bingo_ver_(p_id);
end $$;

-- ---------- Jugar (sin cuenta) ----------
create or replace function public.bingo_mio(p_clave uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare j bingo_jugadores; g bingo_partidas; r jsonb;
begin
  select * into j from bingo_jugadores where clave = p_clave;
  if not found then return null; end if;
  select * into g from bingo_partidas where id = j.partida;
  if j.visto < now() - interval '15 seconds' then update bingo_jugadores set visto = now() where id = j.id; end if;
  r := jsonb_build_object('partida', g.id, 'codigo', g.codigo, 'estado', g.estado, 'ronda', g.ronda, 'nombre', j.nombre, 'nombre_lista', g.nombre_lista,
    'n', cardinality(g.sonadas), 'total', jsonb_array_length(g.canciones), 'linea', g.linea, 'bingo', g.bingo,
    'linea_abierta', bingo_abierto_(g.linea, cardinality(g.sonadas)), 'bingo_abierto', bingo_abierto_(g.bingo, cardinality(g.sonadas)),
    -- quién ha cantado y está pendiente; las canciones no se dicen
    'cantos', coalesce((select jsonb_agg(jsonb_build_object('nombre', k.nombre, 'tipo', x.v->>'tipo') order by x.o)
      from jsonb_array_elements(g.cantos) with ordinality x(v, o) join bingo_jugadores k on k.id = (x.v->>'j')::uuid where g.estado = 'jugando'), '[]'),
    'espera', g.estado = 'jugando' and coalesce(j.fallo_en = cardinality(g.sonadas) and j.fallo_cuando > now() - interval '30 seconds', false),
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

-- p_marcas: casillas marcadas (0 a 15). Motivos: comprobando (lo mira quien dirige), mal, espera, tarde, parada
create or replace function public.bingo_canta(p_clave uuid, p_tipo text, p_marcas int[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare j bingo_jugadores; g bingo_partidas; n int; c int[]; mejor int[]; q int; mq int; premio jsonb; l int[];
  lineas int[][] := array[[0,1,2,3],[4,5,6,7],[8,9,10,11],[12,13,14,15],[0,4,8,12],[1,5,9,13],[2,6,10,14],[3,7,11,15],[0,5,10,15],[3,6,9,12]];
begin
  if p_tipo is null or p_tipo not in ('linea', 'bingo') then raise exception 'No sé qué has cantado'; end if;
  select g1.* into g from bingo_partidas g1 join bingo_jugadores j1 on j1.partida = g1.id where j1.clave = p_clave for update of g1;
  if not found then raise exception 'Ya no estás en esta partida'; end if;
  select * into j from bingo_jugadores where clave = p_clave;
  if g.estado <> 'jugando' then return jsonb_build_object('ok', false, 'motivo', 'parada'); end if;
  n := cardinality(g.sonadas);
  premio := case p_tipo when 'linea' then g.linea else g.bingo end;
  if premio is not null and premio->'ganadores' ? j.nombre then return jsonb_build_object('ok', true); end if;
  if exists (select 1 from jsonb_array_elements(g.cantos) v where v->>'j' = j.id::text and v->>'tipo' = p_tipo) then return jsonb_build_object('ok', false, 'motivo', 'comprobando'); end if;
  if not bingo_abierto_(premio, n) then return jsonb_build_object('ok', false, 'motivo', 'tarde'); end if;
  if j.fallo_en = n and j.fallo_cuando > now() - interval '30 seconds' then return jsonb_build_object('ok', false, 'motivo', 'espera'); end if;
  -- de las líneas marcadas enteras, la que menos canciones tenga sin apuntar
  if p_tipo = 'bingo' then lineas := array[[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]]; end if;
  foreach l slice 1 in array lineas loop
    if l <@ coalesce(p_marcas, '{}') then
      select array_agg(j.carton[i + 1]), count(*) filter (where not j.carton[i + 1] = any(g.sonadas)) into c, q from unnest(l) i;
      if mejor is null or q < mq then mejor := c; mq := q; end if;
    end if;
  end loop;
  if mejor is null then
    update bingo_jugadores set fallo_en = n, fallo_cuando = now(), falsas = falsas + 1 where id = j.id;
    update bingo_partidas set actualizada = now() where id = g.id;
    return jsonb_build_object('ok', false, 'motivo', 'mal');
  end if;
  if mq = 0 then perform bingo_premia_(g.id, j.nombre, p_tipo, false); return jsonb_build_object('ok', true); end if;
  update bingo_partidas set cantos = cantos || jsonb_build_array(jsonb_build_object('j', j.id, 'tipo', p_tipo, 'c', to_jsonb(mejor))), actualizada = now() where id = g.id;
  return jsonb_build_object('ok', false, 'motivo', 'comprobando');
end $$;

-- ---------- Quién puede llamar a lo nuevo (lo que ya estaba conserva sus permisos) ----------
revoke all on function public.bingo_abierto_(jsonb, int), public.bingo_premia_(uuid, text, text, boolean), public.bingo_repasa_(uuid, boolean),
  public.bingo_comprueba(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bingo_comprueba(uuid, uuid, text, boolean) to authenticated;
