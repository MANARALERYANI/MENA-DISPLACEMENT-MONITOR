import { fmt, fmtK } from './data';

// From → to diagram that accounts for ALL movement in the selection: the three main origins
// (same colours as the map arrows) and the five largest destinations are named, the rest is
// folded into "Other". Ribbons that stand for one route carry its data-key, so main.ts can
// link hover to the matching map arrow.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const OTHER = '';

export function sankeySVG(
  routes: { oPc: string; dPc: string; v: number; key: string }[],
  opt: { unit: string; mainOrigins: string[]; nameOf: (pc: string) => string; color: (oPc: string) => string },
): string {
  routes = routes.filter((r) => r.v > 0);
  if (routes.length === 0) return `<p class="empty">No movement in this selection.</p>`;

  const dSum = new Map<string, number>();
  for (const r of routes) dSum.set(r.dPc, (dSum.get(r.dPc) || 0) + r.v);
  const ranked = [...dSum.entries()].sort((a, b) => b[1] - a[1]).map(([pc]) => pc);
  const named = new Set(ranked.length <= 6 ? ranked : ranked.slice(0, 5));

  type Link = { o: string; d: string; v: number; key: string; n: number };
  const links = new Map<string, Link>(), L = new Map<string, number>(), R = new Map<string, number>();
  for (const r of routes) {
    const o = opt.mainOrigins.includes(r.oPc) ? r.oPc : OTHER, d = named.has(r.dPc) ? r.dPc : OTHER;
    const id = o + '|' + d, l = links.get(id) ?? { o, d, v: 0, key: '', n: 0 };
    l.v += r.v; l.n++; l.key = l.n === 1 ? r.key : '';
    links.set(id, l);
    L.set(o, (L.get(o) || 0) + r.v); R.set(d, (R.get(d) || 0) + r.v);
  }
  // Largest first, "Other" always last.
  const order = (m: Map<string, number>) => [...m.entries()].sort((a, b) => Number(a[0] === OTHER) - Number(b[0] === OTHER) || b[1] - a[1]);
  const Ls = order(L), Rs = order(R), total = routes.reduce((s, r) => s + r.v, 0);

  const W = 350, labW = 110, nodeW = 8, top = 22, gap = 10, H = 262, maxN = Math.max(Ls.length, Rs.length);
  const scale = (H - top - 6 - (maxN - 1) * gap) / total;
  const xL = labW, xR = W - labW - nodeW, mid = W / 2;
  type N = { y: number; h: number; off: number; ly: number };
  const place = (rows: [string, number][]) => {
    const used = total * scale + (rows.length - 1) * gap;
    let y = top + (H - top - 6 - used) / 2;
    const out = new Map<string, N>();
    for (const [k, v] of rows) { const h = v * scale; out.set(k, { y, h, off: 0, ly: y + h / 2 }); y += h + gap; }
    // Two-line labels need 27px each: push down, then back up from the bottom edge.
    const ns = [...out.values()];
    ns.forEach((n, i) => { n.ly = Math.max(n.ly, i ? ns[i - 1].ly + 27 : top + 10); });
    for (let i = ns.length - 1; i >= 0; i--) ns[i].ly = Math.min(ns[i].ly, i === ns.length - 1 ? H - 14 : ns[i + 1].ly - 27);
    return out;
  };
  const LP = place(Ls), RP = place(Rs);
  const label = (pc: string, other: string) => (pc === OTHER ? other : opt.nameOf(pc));

  const ribbons = Ls.flatMap(([o]) => Rs.map(([d]) => links.get(o + '|' + d)).filter(Boolean) as Link[]).map((f) => {
    const l = LP.get(f.o)!, r = RP.get(f.d)!, th = f.v * scale;
    const y0 = l.y + l.off + th / 2, y1 = r.y + r.off + th / 2; l.off += th; r.off += th;
    return `<path class="sk-link" data-key="${esc(f.key)}" fill="none" stroke="${opt.color(f.o)}"
      d="M${xL + nodeW} ${y0.toFixed(1)} C${mid} ${y0.toFixed(1)} ${mid} ${y1.toFixed(1)} ${xR} ${y1.toFixed(1)}"
      stroke-width="${Math.max(1, th).toFixed(1)}"><title>${esc(label(f.o, 'Other origins'))} → ${esc(label(f.d, 'Other destinations'))}${f.o && f.o === f.d ? ' (stayed within the area)' : ''}: ${fmt(f.v)} ${esc(opt.unit)}</title></path>`;
  }).join('');

  const nodes = (rows: [string, number][], P: Map<string, N>, left: boolean) => rows.map(([pc, v]) => {
    const n = P.get(pc)!, x = left ? xL : xR, tx = left ? xL - 8 : xR + nodeW + 8, a = left ? 'end' : 'start';
    return `<rect x="${x}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${Math.max(1.5, n.h).toFixed(1)}" rx="2" ${left ? `fill="${opt.color(pc)}"` : 'class="sk-node-dest"'}/>
      <text class="sk-lab" x="${tx}" y="${(n.ly - 2).toFixed(1)}" text-anchor="${a}">${esc(clip(label(pc, 'Other'), 17))}</text>
      <text class="sk-val" x="${tx}" y="${(n.ly + 11).toFixed(1)}" text-anchor="${a}">${fmtK(v)}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Where people left from and where they went">
    <text class="sk-cap" x="${xL + nodeW}" y="10" text-anchor="end">LEFT FROM</text>
    <text class="sk-cap" x="${xR}" y="10" text-anchor="start">ARRIVED IN</text>
    <g class="sk-links">${ribbons}</g>${nodes(Ls, LP, true)}${nodes(Rs, RP, false)}
  </svg>`;
}
