// Exécute l'ingestion complète en local avec un D1 simulé (node:sqlite) et affiche un résumé.
// Usage : node scripts/local-run.mjs [db.sqlite]
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { run, buildSnapshot } from '../src/ingest.js';

const db = new DatabaseSync(process.argv[2] || ':memory:');
db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));

class Stmt {
  constructor(sql) { this.sql = sql; this.args = []; }
  bind(...a) { this.args = a; return this; }
  first() { return db.prepare(this.sql).get(...this.args) ?? null; }
  all() { return { results: db.prepare(this.sql).all(...this.args) }; }
  run() { db.prepare(this.sql).run(...this.args); return { success: true }; }
}
const env = {
  DB: { prepare: (s) => new Stmt(s), batch: async (st) => st.map((s) => s.run()) },
  APP_ORIGIN: 'https://tempo.abpq.cc',
};

for (let i = 0; i < 5; i++) await run(env, { full: true }); // plusieurs passes pour le rattrapage historique
const snap = await buildSnapshot(env);
writeFileSync('/tmp/snapshot.json', JSON.stringify(snap, null, 1));
console.log('saisons', snap.seasons.map((s) => `${s.id}:${s.str.length}${s.complete ? '✓' : ''} R${s.counts.used.RED}/W${s.counts.used.WHITE}/B${s.counts.used.BLUE}`).join('  '));
console.log('statut', JSON.stringify(snap.status));
console.log('officiel', snap.official);
console.log('prévisions');
for (const f of snap.forecast) console.log(f.date, f.color.padEnd(5), String(f.confidence).padEnd(5), f.basis.padEnd(9), JSON.stringify(f.p), Object.entries(f.sources).map(([k, v]) => `${k}:${v.color}`).join(' '), f.reason || '');
console.log('tendance', snap.trend.start, snap.trend.values.length, 'jours ; ex.', JSON.stringify(snap.trend.values.slice(0, 10)));
console.log('taille snapshot', JSON.stringify(snap).length, 'octets');
