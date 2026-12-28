/* Un Postgres de verdad dentro de Node (PGlite) con los tres archivos de sql/: para probar sin tocar los datos reales. */
'use strict';
const fs = require('fs'), path = require('path');
const { PGlite } = require('@electric-sql/pglite');
async function base() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create function public.mt_es_familia() returns boolean language sql stable security definer as $$ select coalesce(current_setting('prueba.familia', true), '') = 'si' $$;
    grant usage on schema public, auth to anon, authenticated;`);
  for (const f of ['bingo.sql', 'bingo-2.sql', 'bingo-3.sql']) await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', f), 'utf8'));
  let cola = Promise.resolve();
  const llama = (quien, fn, args) => {          // como lo haría la API: con el papel de quien llama
    const k = Object.keys(args || {});
    const f = () => db.transaction(async tx => {
      await tx.query(`select set_config('prueba.familia', $1, true)`, [quien === 'familia' ? 'si' : '']);
      await tx.exec('set local role ' + (quien === 'nadie' ? 'anon' : 'authenticated'));
      const r = await tx.query(`select to_jsonb(public.${fn}(${k.map((x, i) => x + ' => $' + (i + 1)).join(', ')})) r`, k.map(x => x === 'p_canciones' ? JSON.stringify(args[x]) : args[x]));
      return r.rows[0].r;
    });
    const p = cola.then(f, f); cola = p.catch(() => {}); return p;
  };
  return { db, llama };
}
module.exports = { base };
