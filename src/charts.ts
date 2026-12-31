import type { CountryPayload } from './types';
import { fmt, fmtK } from './data';

// Inline-SVG / HTML builders — themed through CSS custom properties, no chart lib.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Weekly columns under the map. Weeks before the first recorded movement are left out.
 *  Columns carry data-w; the selected ones are highlighted. `partial` marks a last week
 *  that had not finished when the data was built, so its short column isn't read as a drop. */
export function timelineHTML(c: CountryPayload, selected: Set<number>, partial: boolean): string {
  const first = firstWeek(c);
  const pts = c.perweek.slice(first);
  const max = Math.max(1, ...pts.map((p) => p.total));
  let month = '';
  return pts.map((p) => {
    const w = c.weeks[p.i];
    const m = new Date(w.start + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short' }).slice(0, 3);
    const newYear = m === 'Jan' && p.i > 0 && month && month !== m;   // mark where the next year starts
    const tick = m === month ? '' : newYear ? w.start.slice(0, 4) : m; month = m;
    const on = selected.has(p.i), peak = p.total === max;
    const cls = `tl-col${on ? ' on' : ''}${partial && p.i === c.weeks.length - 1 ? ' partial' : ''}`;
    return `<div class="${cls}" data-w="${p.i}"><div class="tl-plot">${peak ? `<b class="tl-peak">${fmtK(p.total)}</b>` : ''}<i style="height:${p.total > 0 ? Math.max(2, (p.total / max) * 100).toFixed(1) : 0}%"></i></div><span>${tick}</span></div>`;
  }).join('');
}
/** Index of the first week with any recorded movement. */
export function firstWeek(c: CountryPayload): number {
  return Math.max(0, c.perweek.findIndex((p) => p.total > 0));
}

/** "Of every 10 people": ten figures split by how far people went. */
export function tenPeopleSVG(parts: { v: number; cls: string }[]): string {
  const total = parts.reduce((s, p) => s + p.v, 0);
  if (total <= 0) return '';
  // Largest-remainder rounding, so the figures always add up to ten.
  const raw = parts.map((p) => (p.v / total) * 10);
  const n = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - n[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = 10 - n.reduce((a, b) => a + b, 0); k < left; k++) n[order[k][1]]++;
  const cls = parts.flatMap((p, i) => Array(n[i]).fill(p.cls) as string[]);
  return `<svg class="ten" viewBox="0 0 300 58" width="100%" aria-hidden="true">${cls.map((k, i) =>
    `<g class="${k}" transform="translate(${i * 30 + 4} 2)"><circle cx="11" cy="7" r="6.5"/><path d="M3 17h16a3 3 0 0 1 3 3v14a2.6 2.6 0 0 1-5 0v18a2.6 2.6 0 0 1-5 0V38h-2v14a2.6 2.6 0 0 1-5 0V34a2.6 2.6 0 0 1-5 0V20a3 3 0 0 1 3-3z"/></g>`).join('')}</svg>`;
}

/** Ranked list of top areas by value. Rows carry data-pc so main.ts can link hover →
 *  map highlight and click → drill. */
export function barsHTML(items: { pc: string; name: string; value: number; drill: boolean }[], mult = 1, approx = '~'): string {
  const top = items.filter((d) => d.value > 0).sort((a, b) => b.value - a.value).slice(0, 8);
  if (top.length === 0) return `<p class="empty">No movement in this selection.</p>`;
  const max = Math.max(1, ...top.map((d) => d.value));
  return top.map((d) => {
    const w = Math.max(2, (d.value / max) * 100);
    const ppl = mult > 1 ? ` · ${approx}${fmtK(d.value * mult)} people` : '';
    return `<div class="br-row${d.drill ? ' drill' : ''}" data-pc="${esc(d.pc)}" ${d.drill ? 'role="button" tabindex="0"' : ''} title="${esc(d.name)}: ${fmt(d.value)}${ppl}">
      <span class="br-name">${esc(clip(d.name, 18))}</span>
      <span class="br-track"><i style="width:${w.toFixed(1)}%"></i></span>
      <span class="br-val">${fmtK(d.value)}</span>
    </div>`;
  }).join('');
}
