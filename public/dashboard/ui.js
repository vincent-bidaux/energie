// Petits composants d'interface partagés
import { pct, esc } from './util.js';

export const ICON = {
  bolt: '<svg viewBox="0 0 24 24"><path d="M13.2 2 4.5 13.4h6.2L9.8 22l8.7-11.4h-6.2z"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 1.8c1 4 6.4 6.4 6.4 12a6.4 6.4 0 0 1-12.8 0c0-2.9 1.5-4.7 3.1-6.2.1 2 .8 3.5 2 4.3.4-3.9.5-7 1.3-10.1z"/></svg>',
  euro: '<svg viewBox="0 0 24 24"><path d="M15.8 5.2c-.9-.5-2-.8-3.1-.8-3 0-5.4 2-6.2 5H4.6v1.8h1.6v1.6H4.6v1.8h1.9c.8 3 3.2 5 6.2 5 1.2 0 2.3-.3 3.2-.9l-.6-1.9c-.7.4-1.6.7-2.6.7-1.9 0-3.4-1.2-4.1-2.9h4.9v-1.8H8.3v-1.6h5.2V9.4H8.6c.7-1.7 2.2-2.9 4.1-2.9.9 0 1.8.2 2.5.6z"/></svg>',
  thermo: '<svg viewBox="0 0 24 24"><path d="M12 2.5a3 3 0 0 0-3 3v8.3a4.8 4.8 0 1 0 6 0V5.5a3 3 0 0 0-3-3zm0 17.8a2.8 2.8 0 0 1-1.4-5.2l.4-.3V5.5a1 1 0 1 1 2 0v9.3l.4.3a2.8 2.8 0 0 1-1.4 5.2z"/></svg>',
  plug: '<svg viewBox="0 0 24 24"><path d="M8 2.5v5M16 2.5v5M5.5 7.5h13v3a6.5 6.5 0 0 1-13 0zM12 17v4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  gauge: '<svg viewBox="0 0 24 24"><path d="M12 4a9 9 0 0 0-9 9c0 2 .7 3.9 1.8 5.4h14.4A9 9 0 0 0 12 4zm4.6 5.1-3.3 4.6a1.6 1.6 0 1 1-1.9-1.9l4.6-3.3c.4-.3.9.2.6.6z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><path d="M7 2.5v2H5.5A2.5 2.5 0 0 0 3 7v12a2.5 2.5 0 0 0 2.5 2.5h13A2.5 2.5 0 0 0 21 19V7a2.5 2.5 0 0 0-2.5-2.5H17v-2h-2v2H9v-2zM5 9.5h14V19a.5.5 0 0 1-.5.5h-13A.5.5 0 0 1 5 19z"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 2l2.1 6.2L20 10l-5.9 1.8L12 18l-2.1-6.2L4 10l5.9-1.8z"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="2.5" y="4.5" width="19" height="12.5" rx="2.5"/><path d="M8.5 20.5h7"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.6 4.5M20 20v-4.5h-4.5"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h8M16 17h4"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="14" cy="17" r="2"/></svg>',
};

export const ic = (kind, icon) => `<span class="ic ${kind}">${ICON[icon]}</span>`;
export const COLOR_LABEL = { BLUE: 'Bleu', WHITE: 'Blanc', RED: 'Rouge' };
export const COLOR_VAR = { BLUE: 'var(--blue)', WHITE: 'var(--white)', RED: 'var(--red)' };
export const dot = (c) => `<span class="dot ${c || 'none'}"></span>`;
export const pill = (c, text) => `<span class="pill ${c || ''}">${dot(c)}${esc(text)}</span>`;

/**
 * Puce d'écart. Pour une consommation, une hausse est mauvaise (rouge) et une baisse bonne (vert).
 * `neutral` : pas de couleur (ex. température).
 */
export function chip(d, { label = '', neutral = false, threshold = 0.02 } = {}) {
  if (d == null || !Number.isFinite(d)) return '';
  const cls = neutral || Math.abs(d) < threshold ? '' : d > 0 ? 'up' : 'down';
  const arrow = Math.abs(d) < threshold ? '' : d > 0 ? '<svg viewBox="0 0 10 10"><path d="M5 1 9 7H1z"/></svg>' : '<svg viewBox="0 0 10 10"><path d="M5 9 1 3h8z"/></svg>';
  return `<span class="chip ${cls}">${arrow}${pct(d).replace(/^[+−]/, '')}${label ? ` ${label}` : ''}</span>`;
}

export function metric(v, u, { size = '', alt = '' } = {}) {
  return `<div class="metric ${size}"><span class="v">${v}</span>${u ? `<span class="u">${u}</span>` : ''}${alt ? `<span class="alt">${alt}</span>` : ''}</div>`;
}

export function stat(label, value, unit = '', extra = '') {
  return `<div class="stat"><div class="l">${label}</div><div class="v">${value}${unit ? ` <small>${unit}</small>` : ''}</div>${extra ? `<div class="d">${extra}</div>` : ''}</div>`;
}

export function seg(name, options, current) {
  return `<div class="seg" role="group">${options.map(([id, label]) => `<button data-seg="${name}" data-val="${id}" aria-pressed="${id === current}">${label}</button>`).join('')}</div>`;
}

export function pnav(title, sub, { prev = true, next = true } = {}) {
  return `<div class="pnav"><button data-act="prev" ${prev ? '' : 'disabled'} aria-label="Période précédente">‹</button><h3>${title}${sub ? `<span class="sub">${sub}</span>` : ''}</h3><button data-act="next" ${next ? '' : 'disabled'} aria-label="Période suivante">›</button></div>`;
}

export function legend(items) {
  return `<div class="legend">${items.map(([color, label, line]) => `<span><i class="${line ? 'line' : ''}" style="background:${color}"></i>${label}</span>`).join('')}</div>`;
}
