// Flux iCalendar : un évènement « journée entière » par jour Tempo publié
// (saison en cours + précédente), et les prévisions (marquées comme telles).
import { LABEL, FROM_CHAR, addDays, seasonStart, parisNow } from './rules.js';

const EMOJI = { BLUE: '🔵', WHITE: '⚪️', RED: '🔴' };
const d8 = (iso) => iso.replace(/-/g, '');
const esc = (s) => String(s).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');

export function ics(snap, { forecast = true, origin = '' } = {}) {
  const stamp = new Date(snap.generated_at).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const host = 'tempo.abpq.cc'; // identifiants d'événements stables (abonnements existants)
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//abpq//Tempo//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Tempo EDF', 'X-WR-TIMEZONE:Europe/Paris', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  const ev = (date, summary, desc) => lines.push(
    'BEGIN:VEVENT', `UID:${date}@${host}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d8(date)}`, `DTEND;VALUE=DATE:${d8(addDays(date, 1))}`,
    `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc(desc)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT',
  );
  const done = new Set();
  for (const s of snap.seasons.slice(-2)) {
    for (let i = 0; i < s.str.length; i++) {
      const c = FROM_CHAR[s.str[i]]; if (!c) continue;
      const date = addDays(seasonStart(s.id), i);
      done.add(date);
      ev(date, `${EMOJI[c]} Tempo ${LABEL[c]}`, `Couleur officielle publiée par RTE. ${origin}/tempo/`);
    }
  }
  if (forecast) {
    const today = parisNow().date;
    for (const f of snap.forecast) {
      if (f.date <= today || done.has(f.date)) continue;
      ev(f.date, `${EMOJI[f.color]} Tempo ${LABEL[f.color]} (prévision ${Math.round(f.confidence * 100)} %)`, `Prévision, pas la couleur officielle. ${origin}`);
    }
  }
  lines.push('END:VCALENDAR');
  // pliage à 75 octets non nécessaire ici (lignes courtes), CRLF obligatoire
  return lines.join('\r\n') + '\r\n';
}
