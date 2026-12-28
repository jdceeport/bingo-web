/* node pruebas/probar-pagina.js · la página entera con varios móviles de mentira (jsdom) y la base local: quien dirige también juega */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'); const { JSDOM, VirtualConsole } = require('jsdom'); const { base } = require('./base.js');
const R = path.join(__dirname, '..'), lee = f => fs.readFileSync(path.join(R, f), 'utf8');
const HTML = lee('index.html').replace(/<script src="[^"]*"[^>]*><\/script>/g, ''), QR = lee('qr.js');
let ok = 0, mal = 0; const caso = async (t, f) => { try { await f(); ok++; console.log('✅ ' + t); } catch (e) { mal++; console.log('❌ ' + t + '\n   ' + e.stack.split('\n').slice(0, 6).join('\n   ')); } };
const dormir = ms => new Promise(r => setTimeout(r, ms));
const hasta = async (f, que) => { for (let i = 0; i < 200; i++) { let v; try { v = f(); } catch (e) {} if (v) return v; await dormir(15); } throw new Error('no ha llegado: ' + (que || f)); };
(async () => {
  const { llama } = await base(), CANALES = {}, ERRORES = [], VIVOS = new Set();
  const F = (fn, a) => llama('familia', fn, a);
  class Canal { constructor(n) { this.n = n; (CANALES[n] = CANALES[n] || new Set()).add(this); } postMessage(d) { for (const c of CANALES[this.n]) if (c !== this) setTimeout(() => c.onmessage && c.onmessage({ data: d }), 0); } close() { CANALES[this.n].delete(this); } }
  function abre(url, guardado) {
    const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) ERRORES.push(e.message + ' ' + (e.detail && e.detail.stack || '')); });
    const m = { fiestas: [], toasts: [], yt: null };
    const d = new JSDOM(HTML, { url: 'http://localhost:8123/' + url, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
      for (const k in guardado || {}) w.sessionStorage.setItem(k, guardado[k]);
      w.supabase = { createClient: () => ({}) }; w.BroadcastChannel = Canal; w.scrollTo = () => {}; w.eval(QR);
      w.fetch = async (u, o) => { let r; try { r = { data: await llama(o.headers['x-quien'], u.slice(5), JSON.parse(o.body)) }; } catch (e) { r = { error: { message: e.message } }; } return { json: async () => JSON.parse(JSON.stringify(r)) }; };
      w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; if (this.onclose) this.onclose(); };
      w.YT = { Player: function (id, op) { m.yt = { id: '', pausas: 0, loadVideoById(v) { this.id = v.videoId; this.s = v.startSeconds; }, getVideoUrl() { return 'https://www.youtube.com/watch?v=' + this.id; }, pauseVideo() { this.pausas++; }, suena() { op.events.onStateChange({ data: 1 }); } }; setTimeout(() => op.events.onReady(), 0); return m.yt; } };
    } });
    const w = d.window; m.w = w; m.$ = s => w.document.querySelector(s); m.txt = () => w.document.querySelector('#app').textContent; VIVOS.add(m);
    new w.MutationObserver(() => { const f = m.$('#fiesta'); if (f.className === 'on' && f.textContent) m.fiestas.push(f.textContent); }).observe(m.$('#fiesta'), { childList: true });
    new w.MutationObserver(() => m.toasts.push(m.$('#toast').textContent)).observe(m.$('#toast'), { childList: true });
    m.toca = async s => { const b = await hasta(() => { const x = typeof s === 'string' ? m.$(s) : s(); return x && !x.disabled && x; }, 'botón ' + s); b.click(); await dormir(20); };
    m.boton = t => [...w.document.querySelectorAll('button')].find(b => b.textContent.trim() === t); m.pulsa = t => m.toca(() => m.boton(t));
    m.carga = () => { const s = [...w.document.head.querySelectorAll('script')].find(x => /iframe_api/.test(x.src)); if (s && !m.yt) w.onYouTubeIframeAPIReady(); };
    m.cierra = () => { VIVOS.delete(m); if (w.CANAL) w.CANAL.close(); const g = {}; for (let i = 0; i < w.sessionStorage.length; i++) { const k = w.sessionStorage.key(i); g[k] = w.sessionStorage.getItem(k); } const u = w.location.search + w.location.hash; w.close(); return [u, g]; };
    m.recarga = () => abre(...m.cierra());
    return m;
  }
  const y = i => 'vid_-' + String(i).padStart(6, '0');
  const lista = await F('bingo_lista_guardar', { p_id: null, p_nombre: 'Prueba', p_spotify: '', p_canciones: Array.from({ length: 40 }, (_, i) => ({ t: 'Canción ' + i, a: 'Grupo ' + i % 7, y: y(i), s: 30 + i })) });
  /* Ana dirige; Luis y quizá más juegan. Devuelve los móviles con la partida en la pantalla de espera */
  const monta = async (musica, juega = true, otros = ['Luis']) => {
    const g = await F('bingo_crear', { p_lista: lista }), D = abre('#dirigir/' + g.id, { 'bingo-local': '1', 'bingo-musica': JSON.stringify(musica) });
    await hasta(() => D.$('#iYo')); if (musica === 'yt') D.w.carga && D.w.carga();
    if (juega) { D.$('#iYo').value = 'Ana'; await D.pulsa('Yo también juego'); await hasta(() => /Tú también juegas, Ana/.test(D.txt())); }
    const J = []; for (const n of otros) { const m = abre('?p=' + g.codigo); (await hasta(() => m.$('#iNom'))).value = n; await m.pulsa('Quiero mi cartón'); await hasta(() => /Ya estás dentro/.test(m.txt())); J.push(m); }
    await hasta(() => D.w.G.jugadores.length === otros.length + (juega ? 1 : 0), 'jugadores'); return { id: g.id, codigo: g.codigo, D, J };
  };
  const empieza = async p => { await p.D.toca('#bE'); await hasta(() => p.D.w.G.estado === 'jugando'); for (const j of p.J) await hasta(() => j.$('.carton')); };
  const casillas = m => [...m.w.document.querySelectorAll('.cas .t')].map(x => x.textContent), num = t => +t.split(' ')[1];
  const marcaLinea = async (m, q = [0, 1, 2, 3]) => { for (const i of q) if (!m.$('[data-c="' + i + '"]').classList.contains('m')) await m.toca('[data-c="' + i + '"]'); };
  const fuera = p => [p.D, ...p.J].forEach(m => VIVOS.has(m) && m.cierra());

  await caso('«Yo también juego»: entra sin código, cuenta como jugador, y el nombre a medio escribir no se pierde', async () => {
    const p = await monta('sp', false), D = p.D; assert(!D.$('.cambio'));
    D.$('#iYo').focus(); D.$('#iYo').value = 'luis'; D.$('#iYo').dispatchEvent(new D.w.Event('input'));
    const otra = abre('?p=' + p.codigo); (await hasta(() => otra.$('#iNom'))).value = 'Eva'; await otra.pulsa('Quiero mi cartón'); await hasta(() => D.w.G.jugadores.length === 2); p.J.push(otra);
    assert.equal(D.$('#iYo').value, 'luis'); assert.equal(D.w.document.activeElement.id, 'iYo');
    await D.pulsa('Yo también juego'); await hasta(() => D.toasts.some(t => /Ya hay alguien con ese nombre/.test(t))); assert(D.$('#iYo')); assert.equal(D.$('#iYo').value, 'luis');
    D.$('#iYo').value = '  Ana   María '; D.$('#iYo').dispatchEvent(new D.w.Event('input')); await D.pulsa('Yo también juego');
    await hasta(() => /Tú también juegas, Ana María/.test(D.txt())); assert.deepEqual(D.w.G.jugadores.map(j => j.nombre), ['Luis', 'Eva', 'Ana María']); assert.equal(D.w.location.hash, '#dirigir/' + p.id);
    assert.match(D.$('#bE').textContent, /3 jugadores/); await hasta(() => /Ana María/.test(p.J[0].txt()), 'Luis la ve');
    await D.pulsa('No juego'); await D.pulsa('Dejar de jugar'); await hasta(() => D.$('#iYo')); assert.equal(D.w.G.jugadores.length, 2); assert.equal(D.w.lee('jugador'), null);
    fuera(p);
  });
  await caso('quien dirige sin jugar lo ve como siempre: sin cambio de pantalla y con sus preguntas de siempre', async () => {
    const p = await monta('sp', false, ['Luis', 'Eva']); await empieza(p); assert(!p.D.$('.cambio')); assert(!p.D.boton('Mi cartón'));
    await marcaLinea(p.J[0]); await p.J[0].toca('#bL'); await hasta(() => /Luis canta línea/.test(p.D.txt())); assert.match(p.D.txt(), /¿Han sonado estas 4\?/); assert(p.D.boton('No, no vale'));
    await hasta(() => /Quien dirige lo está comprobando/.test(p.J[1].txt())); await p.D.pulsa('Sí, ¡línea!'); await hasta(() => p.J[1].fiestas.some(f => /¡LÍNEA!.*Luis/.test(f))); assert.equal(p.D.w.G.linea.ganadores[0], 'Luis'); fuera(p);
  });
  await caso('Spotify, partida entera: canta quien dirige con canciones sin apuntar, deciden los demás y sale en todas las pantallas', async () => {
    const p = await monta('sp'), L = p.J[0]; let D = p.D; await empieza(p); assert.equal(D.$('.cambio [aria-current]').textContent, 'Dirigir');
    await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton')); assert.equal(D.$('.cambio [aria-current]').textContent, 'Mi cartón'); assert(D.w.document.body.classList.contains('mio'));
    await marcaLinea(D); await D.toca('#bL'); await hasta(() => /Has cantado línea/.test(D.txt()));
    assert.match(D.txt(), /deciden los demás: lee en voz alta estas 4 canciones/); assert(!D.boton('Sí, ¡línea!')); assert(D.fiestas.some(f => /que digan los demás/.test(f)));
    await hasta(() => L.fiestas.some(f => /¿LÍNEA\?.*Ana ha cantado línea/.test(f)));
    await D.pulsa('Dirigir'); await hasta(() => /Has cantado línea/.test(D.txt())); assert(D.boton('Dicen que sí')); await D.pulsa('Mi cartón');          // se puede decidir en las dos
    await D.pulsa('Dicen que no'); await hasta(() => /Falsa alarma/.test(D.txt())); await hasta(() => L.toasts.some(t => /No vale la línea de Ana/.test(t))); assert.equal(D.w.G.linea, null);
    // suena otra, la apunta en «Dirigir», y ya puede volver a cantar
    await D.pulsa('Dirigir'); await D.toca(() => D.$('#can [data-s="' + num(casillas(L)[0]) + '"]')); await hasta(() => D.w.ENVIOS === 0 && D.w.G.sonadas.length === 1);
    await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton')); assert.equal(D.w.document.querySelectorAll('.cas.m').length, 4, 'conserva las marcas');
    await D.toca('#bL'); await D.pulsa('Dicen que sí'); await hasta(() => L.fiestas.some(f => /¡LÍNEA!.*De Ana/.test(f))); await hasta(() => D.fiestas.some(f => /¡Es tuya, Ana!/.test(f)));
    // al cambiar de pantalla no se celebra otra vez lo mismo
    const n = D.fiestas.length; await D.pulsa('Dirigir'); await dormir(150); await D.pulsa('Mi cartón'); await dormir(150); await D.pulsa('Dirigir'); await dormir(150); assert.equal(D.fiestas.length, n);
    // al recargar, en las dos pantallas, sigue teniendo las dos cosas
    D = p.D = D.recarga(); await hasta(() => D.$('.cambio') && /Terminar/.test(D.txt())); await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton')); const antes = casillas(D).join();
    D = p.D = D.recarga(); await hasta(() => D.$('.carton')); assert.equal(casillas(D).join(), antes); assert.equal(D.w.document.querySelectorAll('.cas.m').length, 4); assert(D.boton('Dirigir'));
    // Luis canta bingo mientras Ana mira su cartón: le sale ahí mismo para comprobarlo
    await marcaLinea(L, [...Array(16).keys()]); await L.toca('#bB'); await hasta(() => /Luis canta bingo/.test(D.txt())); assert(D.fiestas.some(f => /¿BINGO\?.*Luis/.test(f))); assert(D.boton('No, no vale')); await D.pulsa('Sí, ¡bingo!');
    await hasta(() => D.fiestas.some(f => /¡BINGO!.*De Luis/.test(f))); await D.pulsa('Ver el resultado'); await hasta(() => /Todo lo que ha sonado/.test(D.txt())); await hasta(() => /Todo lo que ha sonado/.test(L.txt())); assert.match(D.txt(), /pasa a «Dirigir»/);
    // y otra partida, con quien dirige todavía dentro
    await D.pulsa('Dirigir'); await D.pulsa('Otra partida, los mismos'); await hasta(() => /Tú también juegas, Ana/.test(D.txt())); await empieza(p); await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton')); assert.equal(D.w.document.querySelectorAll('.cas.m').length, 0); assert.notEqual(casillas(D).join(), antes);
    fuera(p);
  });
  await caso('YouTube: la música sigue y se apunta sola mientras quien dirige mira su cartón; su línea y su bingo salen solos', async () => {
    const p = await monta('yt'), L = p.J[0]; let D = p.D; await empieza(p); D.carga(); await hasta(() => D.yt); assert.equal(D.$('#yt').hidden, false);
    await D.pulsa('Poner la primera canción'); await hasta(() => D.yt.id); D.yt.suena(); await hasta(() => D.w.G.sonadas.length === 1 && !D.w.ENVIOS); const pausas = D.yt.pausas, primera = D.yt.id;
    await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton')); assert.equal(D.yt.pausas, pausas, 'no se para al cambiar'); assert.equal(D.yt.id, primera); assert.equal(D.$('#yt').hidden, false);
    const pon = async () => { const n = D.w.G.sonadas.length; await D.pulsa(n ? 'Siguiente canción' : 'Poner la primera canción'); D.yt.suena(); await hasta(() => D.w.G.sonadas.length === n + 1, 'se apunta'); };
    const mias = casillas(D).map(num), L4 = D.w.LINEAS, sale = q => q.filter(i => D.w.G.sonadas.includes(mias[i]));
    let linea; while (!(linea = L4.find(l => sale([...l]).length === 4))) await pon();
    assert.equal(D.yt.pausas, pausas); await marcaLinea(D, [...linea]); await D.toca('#bL'); await hasta(() => L.fiestas.some(f => /¡LÍNEA!.*De Ana/.test(f))); assert(!/lee en voz alta/.test(D.txt()));   // todo estaba apuntado: nadie tiene que decidir
    await hasta(() => D.fiestas.some(f => /¡LÍNEA!/.test(f))); const n = D.fiestas.length; await D.pulsa('Dirigir'); await hasta(() => D.w.G.linea); await dormir(150); await D.pulsa('Mi cartón'); await dormir(150); assert.equal(D.fiestas.length, n, 'no se celebra dos veces');
    // recarga en mitad de la partida: vuelve el cartón y el botón de poner la siguiente
    D = p.D = D.recarga(); await hasta(() => D.$('.carton') && !D.$('#yt').hidden); D.carga(); await hasta(() => D.yt); const n0 = D.w.G.sonadas.length; await D.pulsa('Siguiente canción'); await hasta(() => D.yt.id); D.yt.suena(); await hasta(() => D.w.G.sonadas.length === n0 + 1);
    while (sale([...Array(16).keys()]).length < 16) await pon();
    await marcaLinea(D, [...Array(16).keys()]); const antes = D.yt.pausas; await D.toca('#bB'); await hasta(() => L.fiestas.some(f => /¡BINGO!.*De Ana/.test(f))); await hasta(() => D.yt.pausas > antes, 'con el bingo se para la música'); assert.equal(D.$('#ySig').hidden, true);
    await D.pulsa('Dirigir'); await D.pulsa('Ver el resultado'); await hasta(() => /¡Bingo de Ana!/.test(D.txt())); assert(D.boton('Mi cartón')); fuera(p);
  });
  await caso('quien dirige y Luis cantan línea a la vez: empate, cada canto con su pregunta', async () => {
    const p = await monta('sp'), [L] = p.J, D = p.D; await empieza(p); await D.pulsa('Mi cartón'); await hasta(() => D.$('.carton'));
    await marcaLinea(D); await marcaLinea(L); await Promise.all([D.toca('#bL'), L.toca('#bL')]); await hasta(() => D.w.document.querySelectorAll('.canto').length === 2);
    await D.pulsa('Dicen que sí'); await D.pulsa('Sí, ¡línea!'); await hasta(() => L.w.MIO.linea && L.w.MIO.linea.ganadores.length === 2); assert.deepEqual([...L.w.MIO.linea.ganadores].sort(), ['Ana', 'Luis']); fuera(p);
  });
  await caso('ningún error en la página', async () => assert.deepEqual(ERRORES, []));
  console.log(ok + ' bien, ' + mal + ' mal'); process.exit(mal ? 1 : 0);
})();
