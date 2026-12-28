/* node pruebas/probar-base.js [partidas] · las reglas del bingo en un Postgres local */
'use strict';
const assert = require('assert'); const { base } = require('./base.js');
let ok = 0, mal = 0;
const caso = async (t, f) => { try { await f(); ok++; console.log('✅ ' + t); } catch (e) { mal++; console.log('❌ ' + t + '\n   ' + e.stack.split('\n').slice(0, 5).join('\n   ')); } };
const falla = async (p, rx) => { let e; try { await p; } catch (x) { e = x; } assert(e, 'tenía que fallar'); assert.match(e.message, rx); };
const LINEAS = [[0,1,2,3],[4,5,6,7],[8,9,10,11],[12,13,14,15],[0,4,8,12],[1,5,9,13],[2,6,10,14],[3,7,11,15],[0,5,10,15],[3,6,9,12]];
const TODAS = [...Array(16).keys()];
(async () => {
  const { db, llama } = await base();
  const F = (fn, a) => llama('familia', fn, a), N = (fn, a) => llama('nadie', fn, a);
  const songs = n => Array.from({ length: n }, (_, i) => ({ t: 'Canción ' + i, a: 'Grupo ' + i % 7 }));
  const nueva = async (jug, n = 40) => {
    const l = await F('bingo_lista_guardar', { p_id: null, p_nombre: 'Prueba', p_spotify: '', p_canciones: songs(n) });
    const g = await F('bingo_crear', { p_lista: l }), J = [];
    for (let i = 0; i < jug; i++) J.push((await N('bingo_entrar', { p_codigo: g.codigo.toLowerCase(), p_nombre: 'J' + i })).clave);
    return { g, J, l };
  };
  const idx = (g, c) => g.canciones.findIndex(x => x.t === c.t);

  await caso('sin ser de la familia no se dirige nada, ni se ven las tablas', async () => {
    const { g } = await nueva(2);
    for (const [fn, a] of [['bingo_listas_ver', {}], ['bingo_crear', { p_lista: 'x' }], ['bingo_dirige', { p_id: g.id }], ['bingo_empezar', { p_id: g.id }], ['bingo_suena', { p_id: g.id, p_cancion: 1, p_si: true }], ['bingo_terminar', { p_id: g.id }], ['bingo_otra', { p_id: g.id }], ['bingo_comprueba', { p_id: g.id, p_jugador: g.id, p_tipo: 'linea', p_vale: true }], ['bingo_repasa_', { p_id: g.id, p_aojo: true }], ['bingo_inicio', { p_id: g.id, p_cancion: 0, p_s: 5 }], ['bingo_premia_', { p_id: g.id, p_nombre: 'J0', p_tipo: 'linea', p_aojo: true }], ['bingo_ver_', { p_id: g.id }], ['bingo_lista_borrar', { p_id: 'x' }]]) {
      await falla(N(fn, a), /permission denied/);
      await falla(llama('otro', fn, a), /Solo la familia|permission denied/);
    }
    for (const t of ['bingo_listas', 'bingo_partidas', 'bingo_jugadores']) for (const r of ['anon', 'authenticated'])
      await falla(db.transaction(async tx => { await tx.exec('set local role ' + r); await tx.query('select * from ' + t); }), /permission denied/);
  });
  await caso('listas: guardar, limpiar repetidas, cambiar, borrar; enlaces raros no', async () => {
    const id = await F('bingo_lista_guardar', { p_id: null, p_nombre: ' Años 80 ', p_spotify: 'https://open.spotify.com/playlist/abc?si=1', p_canciones: [{ t: ' Bailando ', a: 'Alaska' }, { t: 'bailando', a: 'ALASKA' }, { t: '', a: 'x' }, { t: 'Otra' }] });
    const l = (await F('bingo_listas_ver')).listas.find(x => x.id === id);
    assert.deepEqual(l.canciones, [{ t: 'Bailando', a: 'Alaska' }, { t: 'Otra', a: '' }]); assert.equal(l.nombre, 'Años 80');
    await falla(F('bingo_lista_guardar', { p_id: id, p_nombre: 'x', p_spotify: 'javascript:alert(1)', p_canciones: [] }), /Spotify/);
    await falla(F('bingo_crear', { p_lista: id }), /al menos 20/);
    await F('bingo_lista_borrar', { p_id: id }); assert(!(await F('bingo_listas_ver')).listas.some(x => x.id === id));
  });
  await caso('jugadores: de 2 a 10, sin nombres repetidos, nadie entra a mitad', async () => {
    const { g, J } = await nueva(1);
    await falla(F('bingo_empezar', { p_id: g.id }), /al menos 2/);
    await falla(N('bingo_entrar', { p_codigo: g.codigo, p_nombre: ' j0 ' }), /ese nombre/);
    await falla(N('bingo_entrar', { p_codigo: 'ZZZZZ', p_nombre: 'a' }), /ese código/);
    await falla(N('bingo_entrar', { p_codigo: g.codigo, p_nombre: '  ' }), /nombre/);
    for (let i = 1; i < 10; i++) await N('bingo_entrar', { p_codigo: g.codigo, p_nombre: 'J' + i });
    await falla(N('bingo_entrar', { p_codigo: g.codigo, p_nombre: 'J10' }), /10/);
    const e = await F('bingo_empezar', { p_id: g.id }); assert.equal(e.jugadores.length, 10); assert(e.jugadores.every(j => j.faltan === 16));
    await N('bingo_salir', { p_clave: J[0] }); assert.equal(await N('bingo_mio', { p_clave: J[0] }), null);
    await falla(N('bingo_entrar', { p_codigo: g.codigo, p_nombre: 'Tarde' }), /ya ha empezado/);
  });
  await caso('al jugador no se le dice qué ha sonado hasta el final', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id }); await F('bingo_suena', { p_id: g.id, p_cancion: 3, p_si: true });
    let m = await N('bingo_mio', { p_clave: J[0] });
    assert.equal(m.n, 1); assert.equal(m.carton.length, 16); assert(!('sonaron' in m) && !('orden' in m) && !('sonadas' in m) && !('canciones' in m));
    await F('bingo_terminar', { p_id: g.id }); m = await N('bingo_mio', { p_clave: J[0] }); assert.deepEqual(m.orden.map(x => x.t), ['Canción 3']);
  });
  await caso('quitar una canción: sí por error, no si ya ha dado un premio', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id });
    const m = await N('bingo_mio', { p_clave: J[0] }); const c = m.carton.map(x => idx(g, x));
    await F('bingo_suena', { p_id: g.id, p_cancion: c[0], p_si: true }); await F('bingo_suena', { p_id: g.id, p_cancion: c[0], p_si: true });
    let e = await F('bingo_suena', { p_id: g.id, p_cancion: c[0], p_si: false }); assert.deepEqual(e.sonadas, []);
    for (const i of [0, 1, 2, 3]) await F('bingo_suena', { p_id: g.id, p_cancion: c[i], p_si: true });
    assert.equal((await N('bingo_canta', { p_clave: J[0], p_tipo: 'linea', p_marcas: [0, 1, 2, 3] })).ok, true);
    await falla(F('bingo_suena', { p_id: g.id, p_cancion: c[1], p_si: false }), /premio/);
    e = await F('bingo_suena', { p_id: g.id, p_cancion: c[4], p_si: true }); e = await F('bingo_suena', { p_id: g.id, p_cancion: c[4], p_si: false }); assert.equal(e.sonadas.length, 4);
    await falla(F('bingo_suena', { p_id: g.id, p_cancion: 99, p_si: true }), /no está en la lista/);
  });
  const canta = (J, k, t, q) => N('bingo_canta', { p_clave: J[k], p_tipo: t, p_marcas: q });
  const mio = (J, k) => N('bingo_mio', { p_clave: J[k] }), dirige = g => F('bingo_dirige', { p_id: g.id });
  const suena = (g, i, si = true) => F('bingo_suena', { p_id: g.id, p_cancion: i, p_si: si });
  const decide = (g, e, i, vale) => F('bingo_comprueba', { p_id: g.id, p_jugador: e.cantos[i].j, p_tipo: e.cantos[i].tipo, p_vale: vale });
  const cartonDe = async (g, J, k) => (await mio(J, k)).carton.map(x => idx(g, x));
  const pasa = s => db.exec("update bingo_jugadores set fallo_cuando = fallo_cuando - interval '" + s + " seconds'; update bingo_partidas set linea = jsonb_set(linea, '{en}', to_jsonb((linea->>'en')::timestamptz - interval '" + s + " seconds')) where linea ? 'en'");

  await caso('línea sin ninguna canción apuntada (el fallo del 27 de diciembre): se enteran todos y quien dirige la da', async () => {
    const { g, J } = await nueva(3); await F('bingo_empezar', { p_id: g.id }); const c = await cartonDe(g, J, 0);
    assert.deepEqual(await canta(J, 0, 'linea', [4, 5, 6, 7]), { ok: false, motivo: 'comprobando' });
    assert.equal((await canta(J, 0, 'linea', [4, 5, 6, 7])).motivo, 'comprobando');          // pulsar dos veces no la repite
    for (const k of [0, 1, 2]) { const m = await mio(J, k); assert.deepEqual(m.cantos, [{ nombre: 'J0', tipo: 'linea' }]); assert.equal(m.linea, null); assert.equal(m.espera, false); }
    let e = await dirige(g); assert.equal(e.cantos.length, 1); assert.deepEqual(e.cantos[0].c, c.slice(4, 8));
    e = await decide(g, e, 0, true); assert.deepEqual(e.linea.ganadores, ['J0']); assert.equal(e.linea.aojo, true); assert.deepEqual(e.cantos, []); assert.deepEqual(e.sonadas, c.slice(4, 8));
    for (const k of [0, 1, 2]) { const m = await mio(J, k); assert.deepEqual(m.linea.ganadores, ['J0']); assert.equal(m.estado, 'jugando'); assert.deepEqual(m.cantos, []); }
    assert.equal((await canta(J, 0, 'linea', [4, 5, 6, 7])).ok, true); assert.deepEqual((await dirige(g)).linea.ganadores, ['J0']);   // línea repetida
    // y la partida sigue hasta el bingo, también sin apuntar nada
    assert.equal((await canta(J, 1, 'bingo', TODAS.slice(1))).motivo, 'mal');
    assert.equal((await canta(J, 2, 'bingo', TODAS)).motivo, 'comprobando'); e = await dirige(g); assert.equal(e.cantos[0].c.length, 16);
    e = await decide(g, e, 0, true); assert.deepEqual(e.bingo.ganadores, ['J2']); assert.deepEqual(e.linea.ganadores, ['J0']); assert.equal(e.jugadores[2].faltan, 0);
    assert.deepEqual((await mio(J, 1)).bingo.ganadores, ['J2']);
    await F('bingo_terminar', { p_id: g.id }); assert.equal((await mio(J, 2)).sonaron.length, 16);
  });
  await caso('dos cantan línea a la vez sin apuntar: empate; decidir dos veces no estropea nada', async () => {
    const { g, J } = await nueva(3); await F('bingo_empezar', { p_id: g.id });
    await Promise.all([canta(J, 0, 'linea', [0, 1, 2, 3]), canta(J, 1, 'linea', [0, 4, 8, 12])]);
    const e = await dirige(g); assert.equal(e.cantos.length, 2);
    await decide(g, e, 0, true); await decide(g, e, 0, true); let x = await decide(g, e, 1, true);
    assert.deepEqual([...x.linea.ganadores].sort(), ['J0', 'J1']); assert.deepEqual(x.cantos, []); assert.equal(new Set(x.sonadas).size, x.sonadas.length);
    x = await decide(g, e, 1, false); assert.deepEqual([...x.linea.ganadores].sort(), ['J0', 'J1']); assert(x.jugadores.every(j => j.falsas === 0));
    assert.equal((await mio(J, 2)).linea_abierta, true); await pasa(121);                    // pasado el rato ya no es empate
    assert.equal((await mio(J, 2)).linea_abierta, false); assert.equal((await canta(J, 2, 'linea', [0, 1, 2, 3])).motivo, 'tarde');
  });
  await caso('quien dirige dice que no vale: solo espera ese jugador, y no para siempre', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id }); await canta(J, 0, 'linea', [0, 1, 2, 3]);
    const e = await decide(g, await dirige(g), 0, false); assert.equal(e.linea, null); assert.deepEqual(e.sonadas, []); assert.equal(e.jugadores[0].falsas, 1);
    assert.equal((await mio(J, 0)).espera, true); assert.equal((await mio(J, 1)).espera, false); assert.equal((await canta(J, 0, 'linea', [0, 1, 2, 3])).motivo, 'espera');
    await pasa(31); assert.equal((await mio(J, 0)).espera, false); assert.equal((await canta(J, 0, 'linea', [0, 1, 2, 3])).motivo, 'comprobando');
  });
  await caso('faltaba por apuntar la que está sonando: al apuntarla, la línea se da sola', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id }); const c = await cartonDe(g, J, 0);
    for (const i of [0, 1, 2]) await suena(g, c[i]);
    await canta(J, 0, 'linea', [0, 1, 2, 3]); assert.equal((await dirige(g)).linea, null);
    const e = await suena(g, c[3]); assert.deepEqual(e.linea.ganadores, ['J0']); assert.equal(e.linea.n, 4); assert.equal(e.linea.aojo, false); assert.deepEqual(e.cantos, []);
  });
  await caso('si quien ha cantado se va, su canto desaparece; otra partida empieza limpia', async () => {
    const { g, J } = await nueva(3); await F('bingo_empezar', { p_id: g.id });
    await canta(J, 0, 'linea', [0, 1, 2, 3]); await canta(J, 1, 'linea', [0, 1, 2, 3]); await N('bingo_salir', { p_clave: J[0] });
    assert.deepEqual((await dirige(g)).cantos.map(x => x.nombre), ['J1']); assert.deepEqual((await mio(J, 2)).cantos.map(x => x.nombre), ['J1']);
    await F('bingo_terminar', { p_id: g.id }); assert.deepEqual((await mio(J, 1)).cantos, []);
    await F('bingo_otra', { p_id: g.id }); const e = await F('bingo_empezar', { p_id: g.id }); assert.deepEqual(e.cantos, []); assert.equal(e.linea, null);
  });
  await caso('apuntando bien: sin marcar no vale, una marca de más no estropea, línea tarde no vale', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id }); const c = await cartonDe(g, J, 0);
    for (const i of [0, 5, 10, 15]) await suena(g, c[i]);
    assert.equal((await canta(J, 0, 'linea', [0, 5, 10])).motivo, 'mal');          // sonó, pero no la tenía marcada
    assert.equal((await canta(J, 0, 'linea', [0, 5, 10, 15])).motivo, 'espera'); assert.equal((await mio(J, 0)).espera, true);
    const libres = g.canciones.map((_, i) => i).filter(i => !c.includes(i));
    await suena(g, libres[0]); assert.equal((await mio(J, 0)).espera, false);
    assert.equal((await canta(J, 0, 'linea', [0, 5, 10, 15, 7])).ok, true);
    await suena(g, libres[1]); assert.equal((await canta(J, 1, 'linea', TODAS)).motivo, 'tarde');
  });
  await caso('otra partida: mismos jugadores, cartones nuevos, y se puede cambiar de lista', async () => {
    const { g, J } = await nueva(3); await F('bingo_empezar', { p_id: g.id }); const a = await N('bingo_mio', { p_clave: J[0] });
    await F('bingo_terminar', { p_id: g.id });
    const l2 = await F('bingo_lista_guardar', { p_id: null, p_nombre: 'Otra', p_spotify: '', p_canciones: songs(25).map(x => ({ t: 'N' + x.t, a: '' })) });
    const o = await F('bingo_otra', { p_id: g.id, p_lista: l2 }); assert.equal(o.ronda, 2); assert.equal(o.jugadores.length, 3); assert.equal(o.nombre_lista, 'Otra');
    assert(!('carton' in await N('bingo_mio', { p_clave: J[0] })));
    await F('bingo_empezar', { p_id: g.id }); const b = await N('bingo_mio', { p_clave: J[0] }); assert.notDeepEqual(a.carton, b.carton);
  });
  await caso('YouTube: el vídeo y el segundo se guardan limpios; se corrigen jugando y se quedan en la lista', async () => {
    const y = i => 'vid_-' + String(i).padStart(6, '0');
    const c = songs(22).map((x, i) => ({ ...x, y: y(i), s: 60 + i })); c[1].y = '"><script>'; c[2].s = 'abc'; c[3].s = -4; delete c[4].y;
    const id = await F('bingo_lista_guardar', { p_id: null, p_nombre: 'YT', p_spotify: '', p_canciones: c }), lista = async () => (await F('bingo_listas_ver')).listas.find(x => x.id === id).canciones;
    let l = await lista(); assert.deepEqual(l[0], { t: 'Canción 0', a: 'Grupo 0', y: y(0), s: 60 }); assert(!('y' in l[1]) && !('s' in l[1])); assert.equal(l[2].s, 0); assert.equal(l[3].s, 0); assert(!('y' in l[4]) && !('s' in l[4]));
    const g = await F('bingo_crear', { p_lista: id });
    await F('bingo_inicio', { p_id: g.id, p_cancion: 5, p_s: 83 }); assert.equal((await dirige(g)).canciones[5].s, 83); l = await lista(); assert.equal(l[5].s, 83); assert.equal(l[6].s, 66); assert.equal(l.length, 22);
    await falla(F('bingo_inicio', { p_id: g.id, p_cancion: 4, p_s: 5 }), /no tiene vídeo/); await falla(F('bingo_inicio', { p_id: g.id, p_cancion: 99, p_s: 5 }), /no tiene vídeo/); await falla(F('bingo_inicio', { p_id: g.id, p_cancion: 5, p_s: -1 }), /no vale/);
    // si en la lista se ha cambiado el vídeo mientras tanto, no se pisa
    const n = (await lista()).map((x, i) => i === 5 ? { ...x, y: y(99), s: 10 } : x); await F('bingo_lista_guardar', { p_id: id, p_nombre: 'YT', p_spotify: '', p_canciones: n });
    await F('bingo_inicio', { p_id: g.id, p_cancion: 5, p_s: 90 }); assert.equal((await lista())[5].s, 10);
  });
  const P = +process.argv[2] || 60;
  await caso(P + ' partidas enteras al azar: premios siempre al primero, empates incluidos', async () => {
    let empL = 0, empB = 0;
    for (let k = 0; k < P; k++) {
      const n = 2 + k % 9, tam = [20, 30, 40][k % 3]; const { g, J } = await nueva(n, tam); await F('bingo_empezar', { p_id: g.id });
      const C = []; for (const c of J) C.push((await N('bingo_mio', { p_clave: c })).carton.map(x => idx(g, x)));
      assert(C.every(c => new Set(c).size === 16 && !c.includes(-1))); assert.equal(new Set(C.map(c => [...c].sort().join())).size, n);
      const orden = g.canciones.map((_, i) => i).sort(() => Math.random() - .5), son = new Set(); let L = null, B = null;
      for (const s of orden) {
        await F('bingo_suena', { p_id: g.id, p_cancion: s, p_si: true }); son.add(s);
        const q = C.map(c => TODAS.filter(i => son.has(c[i])));
        const tL = q.map((m, i) => LINEAS.some(l => l.every(x => m.includes(x))) ? i : -1).filter(i => i >= 0), tB = q.map((m, i) => m.length === 16 ? i : -1).filter(i => i >= 0);
        if (!L && tL.length) { L = tL; for (const r of await Promise.all(tL.map(i => N('bingo_canta', { p_clave: J[i], p_tipo: 'linea', p_marcas: q[i] })))) assert(r.ok); if (tL.length > 1) empL++; }
        if (tB.length) { B = tB; for (const i of tB) assert((await N('bingo_canta', { p_clave: J[i], p_tipo: 'bingo', p_marcas: TODAS })).ok); if (tB.length > 1) empB++; break; }
      }
      const e = await F('bingo_dirige', { p_id: g.id });
      assert.deepEqual([...e.linea.ganadores].sort(), L.map(i => 'J' + i).sort()); assert.deepEqual([...e.bingo.ganadores].sort(), B.map(i => 'J' + i).sort());
      assert(e.jugadores.filter(j => j.faltan === 0).length === B.length);
      const libre = orden.find(s => !son.has(s)); if (libre !== undefined) await falla(F('bingo_suena', { p_id: g.id, p_cancion: libre, p_si: true }), /Ya hay bingo/);
    }
    console.log('   empates: ' + empL + ' de línea, ' + empB + ' de bingo');
  });
  // ¿cuánto dura? (canciones hasta la línea y el bingo)
  for (const [N_, js] of [[25, 6], [30, 6], [40, 2], [40, 6], [40, 10], [50, 6]]) {
    let sl = 0, sb = 0; const R = 1500;
    for (let r = 0; r < R; r++) { const pos = () => { const a = [...Array(N_).keys()]; for (let i = N_ - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a.slice(0, 16); };
      let l = 99, b = 99; for (let j = 0; j < js; j++) { const c = pos(); b = Math.min(b, Math.max(...c)); LINEAS.forEach(x => { l = Math.min(l, Math.max(...x.map(i => c[i]))); }); } sl += l + 1; sb += b + 1; }
    console.log('   ' + N_ + ' canciones, ' + js + ' jugadores: línea ~' + Math.round(sl / R) + ', bingo ~' + Math.round(sb / R));
  }
  console.log(ok + ' bien, ' + mal + ' mal'); process.exit(mal ? 1 : 0);
})();
