// Alertes email la veille d'un jour blanc ou rouge, pour les comptes qui l'ont activé
// (préférence prefs.alerts = { red: bool, white: bool }).
import { LABEL, addDays } from './rules.js';
import { tariffAt } from './tariffs.js';

const fmtDate = (iso) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  .format(new Date(`${iso}T12:00:00Z`));
const HEX = { RED: '#ff453a', WHITE: '#f2f2f7', BLUE: '#0a84ff' };

export async function sendAlerts(env, snap, today) {
  const tomorrow = addDays(today, 1);
  const color = snap.official[tomorrow];
  if (!color || color === 'BLUE' || !env.EMAIL) return 0;
  const key = color === 'RED' ? 'red' : 'white';
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email, p.data FROM users u JOIN prefs p ON p.user_id = u.id
     WHERE NOT EXISTS (SELECT 1 FROM alert_log a WHERE a.user_id = u.id AND a.date = ?) LIMIT 200`,
  ).bind(tomorrow).all();
  const price = tariffAt(tomorrow)[color];
  const left = snap.seasons.at(-1)?.counts?.remaining?.[color];
  let sent = 0;
  for (const u of results) {
    let p; try { p = JSON.parse(u.data); } catch { continue; }
    if (!p?.alerts?.[key]) continue;
    const day = fmtDate(tomorrow);
    const subject = `Demain, ${day} : jour ${LABEL[color].toLowerCase()} Tempo`;
    const text = `Demain (${day}) est un jour ${LABEL[color]}.\nHeures pleines 6h–22h : ${price.HP.toFixed(4)} €/kWh\nHeures creuses 22h–6h : ${price.HC.toFixed(4)} €/kWh\nJours ${LABEL[color].toLowerCase()}s restants : ${left ?? '—'}\n\n${env.APP_ORIGIN}/tempo/\nPour arrêter ces alertes : Réglages → Alertes.`;
    const html = `<!doctype html><html><body style="margin:0;background:#000;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',Helvetica,Arial,sans-serif;color:#f5f5f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:36px 12px"><tr><td align="center">
<table role="presentation" width="420" cellpadding="0" cellspacing="0" style="max-width:420px;background:#1c1c1e;border-radius:20px;padding:28px">
<tr><td style="font-size:13px;font-weight:600;letter-spacing:.08em;color:#8e8e93">TEMPO · DEMAIN</td></tr>
<tr><td style="padding:16px 0 6px"><span style="display:inline-block;width:14px;height:14px;border-radius:7px;background:${HEX[color]};vertical-align:middle"></span>
<span style="font-size:30px;font-weight:700;vertical-align:middle;padding-left:8px">${LABEL[color]}</span></td></tr>
<tr><td style="font-size:15px;color:#8e8e93;text-transform:capitalize">${day}</td></tr>
<tr><td style="padding-top:18px;font-size:15px;line-height:1.6">Heures pleines 6h–22h : <b>${price.HP.toFixed(4).replace('.', ',')} €/kWh</b><br>Heures creuses 22h–6h : <b>${price.HC.toFixed(4).replace('.', ',')} €/kWh</b><br>Jours ${LABEL[color].toLowerCase()}s restants : <b>${left ?? '—'}</b></td></tr>
<tr><td style="padding-top:22px;font-size:13px;color:#8e8e93"><a href="${env.APP_ORIGIN}/tempo/" style="color:#0a84ff">Ouvrir Tempo</a> · Pour arrêter ces alertes : Réglages → Alertes</td></tr>
</table></td></tr></table></body></html>`;
    try {
      await env.EMAIL.send({ to: u.email, from: { email: env.MAIL_FROM, name: 'Tempo' }, subject, text, html });
      await env.DB.prepare('INSERT OR IGNORE INTO alert_log (user_id, date, color, sent_at) VALUES (?, ?, ?, ?)').bind(u.id, tomorrow, color, Date.now()).run();
      sent++;
    } catch (e) {
      console.error('alert send failed', String(e));
    }
  }
  return sent;
}
