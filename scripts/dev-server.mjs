// Serveur local : sert public/ et l'API du Worker sur une base SQLite (créée par `npm run local`).
// Usage : node --no-warnings scripts/dev-server.mjs [/tmp/tempo.sqlite] [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { extname, join } from 'node:path';
import worker from '../src/worker.js';

const db = new DatabaseSync(process.argv[2] || '/tmp/tempo.sqlite');
class Stmt {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...a) { this.args = a; return this; }
  first() { return db.prepare(this.sql).get(...this.args) ?? null; }
  all() { return { results: db.prepare(this.sql).all(...this.args) }; }
  run() { db.prepare(this.sql).run(...this.args); return { success: true }; }
}
const TYPES = { '.json': 'application/json', '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const pub = new URL('../public/', import.meta.url).pathname;
const env = {
  DB: { prepare: (s) => new Stmt(s), batch: async (st) => st.map((s) => s.run()) },
  APP_ORIGIN: 'http://localhost:' + (+process.argv[3] || 8787),
  DASHBOARD_EMAILS: process.env.DASHBOARD_EMAILS || 'moi@exemple.fr',
  INGEST_TOKEN: process.env.INGEST_TOKEN || 'dev-ingest',
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || 'dev-admin',
  EMAIL: { send: async (m) => console.log('EMAIL →', m.to, m.subject) },
  MAIL_FROM: 'noreply@abpq.cc',
  ASSETS: {
    async fetch(req) {
      let p = new URL(req.url).pathname;
      if (!extname(p) && !p.endsWith('/')) return new Response(null, { status: 307, headers: { location: `${p}/` } });
      if (!extname(p)) p = `${p.replace(/\/+$/, '')}/index.html`;
      try { return new Response(await readFile(join(pub, p)), { headers: { 'content-type': TYPES[extname(p)] || 'application/octet-stream' } }); }
      catch { return new Response('not found', { status: 404 }); }
    },
  },
};
createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await worker.fetch(new Request(`http://${req.headers.host || 'localhost'}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), env, {});
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(+process.argv[3] || 8787, () => console.log('http://localhost:' + (+process.argv[3] || 8787)));
