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
    for (const [fn, a] of [['bingo_listas_ver', {}], ['bingo_crear', { p_lista: 'x' }], ['bingo_dirige', { p_id: g.id }], ['bingo_empezar', { p_id: g.id }], ['bingo_suena', { p_id: g.id, p_cancion: 1, p_si: true }], ['bingo_terminar', { p_id: g.id }], ['bingo_otra', { p_id: g.id }], ['bingo_ver_', { p_id: g.id }], ['bingo_lista_borrar', { p_id: 'x' }]]) {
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
  await caso('cantar mal: espera a la siguiente canción; sin marcar no vale; línea tarde no vale', async () => {
    const { g, J } = await nueva(2); await F('bingo_empezar', { p_id: g.id });
    const m = await N('bingo_mio', { p_clave: J[0] }); const c = m.carton.map(x => idx(g, x));
    for (const i of [0, 5, 10]) await F('bingo_suena', { p_id: g.id, p_cancion: c[i], p_si: true });
    const canta = (k, t, q) => N('bingo_canta', { p_clave: J[k], p_tipo: t, p_marcas: q });
    assert.equal((await canta(0, 'linea', [0, 5, 10, 15])).motivo, 'mal'); assert.equal((await canta(0, 'linea', [0, 5, 10, 15])).motivo, 'espera');
    assert.equal((await N('bingo_mio', { p_clave: J[0] })).espera, true);
    await F('bingo_suena', { p_id: g.id, p_cancion: c[15], p_si: true });
    assert.equal((await N('bingo_mio', { p_clave: J[0] })).espera, false);
    assert.equal((await canta(0, 'linea', [0, 5, 10])).motivo, 'mal');          // sonó, pero no la tenía marcada
    const otra = g.canciones.map((_, i) => i).find(i => !c.includes(i));
    await F('bingo_suena', { p_id: g.id, p_cancion: otra, p_si: true });
    assert.equal((await canta(0, 'linea', [0, 5, 10, 15, 7])).ok, true);        // una marca de más no estropea la línea
    for (let i = 0; i < 40; i++) if (i !== otra && !c.includes(i)) { await F('bingo_suena', { p_id: g.id, p_cancion: i, p_si: true }); break; }
    assert.equal((await canta(1, 'linea', TODAS)).motivo, 'tarde');
  });
  await caso('otra partida: mismos jugadores, cartones nuevos, y se puede cambiar de lista', async () => {
    const { g, J } = await nueva(3); await F('bingo_empezar', { p_id: g.id }); const a = await N('bingo_mio', { p_clave: J[0] });
    await F('bingo_terminar', { p_id: g.id });
    const l2 = await F('bingo_lista_guardar', { p_id: null, p_nombre: 'Otra', p_spotify: '', p_canciones: songs(25).map(x => ({ t: 'N' + x.t, a: '' })) });
    const o = await F('bingo_otra', { p_id: g.id, p_lista: l2 }); assert.equal(o.ronda, 2); assert.equal(o.jugadores.length, 3); assert.equal(o.nombre_lista, 'Otra');
    assert(!('carton' in await N('bingo_mio', { p_clave: J[0] })));
    await F('bingo_empezar', { p_id: g.id }); const b = await N('bingo_mio', { p_clave: J[0] }); assert.notDeepEqual(a.carton, b.carton);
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
