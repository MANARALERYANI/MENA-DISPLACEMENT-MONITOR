import type { CountryPayload, DFlow } from './types';
import type { RGB } from './data';
import { fmt } from './data';

// Circular origin → destination plot. Districts sit around a ring, grouped by governorate
// (clockwise from west to east). Each arrow starts wide on the solid part of the ring, where
// people left, narrows, and ends in a pointed head at the pale part, where they arrived.
// Everything is laid out in real pixels, so text stays readable at any size.

export interface CNode { id: string; g: string; name: string; group: string; out: number; in: number; }
export interface CLink { id: string; from: CNode; to: CNode; v: number; }
export interface CircleModel { nodes: CNode[]; links: CLink[]; total: number; }
/** Which governorates and districts get their own place on the ring. */
export interface CirclePlan { groups: string[]; named: Set<string>; }

const FAR = 'far';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Flows of the chosen weeks; with G, only those that arrived in that governorate. */
export function districtFlows(c: CountryPayload, idxs: number[], G: string | null): DFlow[] {
  return idxs.flatMap((i) => c.perweek[i]?.dflows ?? []).filter((f) => !G || f.dg === G);
}

/** Planned from the WHOLE dataset, so places keep their position when the period changes. */
export function planCircle(c: CountryPayload, G: string | null, compact: boolean): CirclePlan {
  const gov = new Map<string, number>(), dist = new Map<string, number>();
  let total = 0;
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) || 0) + v);
  for (const f of districtFlows(c, c.weeks.map((w) => w.i), G)) {
    add(gov, f.og, f.hh); add(gov, f.dg, f.hh); add(dist, f.od, f.hh); add(dist, f.dd, f.hh);
    total += 2 * f.hh;
  }
  const groups = [...gov].filter(([, v]) => v >= total * 0.015).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g]) => g)
    .sort((a, b) => (c.gov[a]?.lon ?? 99) - (c.gov[b]?.lon ?? 99));
  const named = new Set(compact ? [] : [...dist].filter(([, v]) => v >= total * 0.011).sort((a, b) => b[1] - a[1]).slice(0, 22).map(([d]) => d));
  return { groups, named };
}

export function buildCircle(flows: DFlow[], plan: CirclePlan, nameOf: (pc: string) => string): CircleModel {
  const nodes = new Map<string, CNode>(), links = new Map<string, CLink>();
  const node = (g: string, d: string) => {
    const inGroup = plan.groups.includes(g), own = inGroup && plan.named.has(d);
    const id = own ? d : inGroup ? g + ':rest' : FAR;
    let n = nodes.get(id);
    if (!n) {
      const all = !plan.groups.some((x) => x === g && [...plan.named].some((p) => p.startsWith(g)));
      const name = own ? nameOf(d) : !inGroup ? 'Other governorates' : all ? nameOf(g) : 'Other districts';
      nodes.set(id, n = { id, g: inGroup ? g : FAR, name, group: inGroup ? nameOf(g) : 'Other governorates', out: 0, in: 0 });
    }
    return n;
  };
  let total = 0;
  for (const f of flows) {
    if (f.hh <= 0) continue;
    const a = node(f.og, f.od), b = node(f.dg, f.dd), id = a.id + '>' + b.id;
    const l = links.get(id) ?? { id, from: a, to: b, v: 0 };
    l.v += f.hh; links.set(id, l); a.out += f.hh; b.in += f.hh; total += f.hh;
  }
  const rank = (n: CNode) => (n.g === FAR ? 99 : plan.groups.indexOf(n.g));
  const rest = (n: CNode) => Number(!plan.named.has(n.id));
  // Largest over the dataset first (`named` is already sorted that way), "Other districts" last.
  const pos = [...plan.named];
  return {
    nodes: [...nodes.values()].sort((a, b) => rank(a) - rank(b) || rest(a) - rest(b) || pos.indexOf(a.id) - pos.indexOf(b.id)),
    links: [...links.values()].sort((a, b) => b.v - a.v), total,
  };
}

const TAU = Math.PI * 2;
// Long names are cut after a whole word: "Al Madaribah Wa Al Aarah" → "Al Madaribah…".
const shorten = (s: string) => (s.length <= 18 ? s : s.slice(0, 16).replace(/\s+(Wa|\S*)$/, '').replace(/\s+Wa$/, '') + '…');
export function circleSVG(m: CircleModel, o: {
  w: number; h: number; top: number; compact: boolean; canOpen: (g: string) => boolean; color: (g: string) => RGB;
}): { svg: string; shown: number; share: number } {
  const { w, h, compact } = o;
  const cx = w / 2, cy = h / 2 + (compact ? 4 : 0);
  const labW = compact ? 0 : 92;
  const R = Math.max(70, Math.min(h / 2 - (compact ? 74 : labW + 24), w / 2 - (compact ? 74 : labW + 70)));
  const ring = compact ? 11 : Math.max(12, R * 0.05);
  const pt = (t: number, r: number) => [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  const P = (t: number, r: number) => { const [x, y] = pt(t, r); return x.toFixed(1) + ' ' + y.toFixed(1); };
  const band = (a: number, b: number, r0: number, r1: number) => {
    const big = b - a > Math.PI ? 1 : 0;
    return `M${P(a, r0)}A${r0} ${r0} 0 ${big} 1 ${P(b, r0)}L${P(b, r1)}A${r1} ${r1} 0 ${big} 0 ${P(a, r1)}Z`;
  };
  const css = (g: string) => `rgb(${o.color(g).join(',')})`;

  // ---- angles: each place gets an arc = people who left + people who arrived
  const groups = [...new Set(m.nodes.map((n) => n.g))];
  const gapG = 0.075, gapN = 0.013;
  const k = (TAU - gapG * groups.length - gapN * (m.nodes.length - groups.length)) / (2 * m.total);
  const at = new Map<CNode, { a: number; mid: number; b: number }>();
  let t = -Math.PI / 2 - 0.62;
  m.nodes.forEach((n, i) => {
    if (i) t += m.nodes[i - 1].g === n.g ? gapN : gapG;
    at.set(n, { a: t, mid: t + n.out * k, b: t + (n.out + n.in) * k });
    t += (n.out + n.in) * k;
  });
  const centre = (n: CNode) => (at.get(n)!.a + at.get(n)!.b) / 2;
  // Clockwise distance, largest first, keeps arrows from crossing at the ring; moves within a
  // place sit in the middle so they form a small loop.
  const key = (n: CNode, other: CNode) => -((((centre(other) - centre(n)) % TAU) + TAU) % TAU);
  const start = new Map<CLink, [number, number]>(), end = new Map<CLink, { t: number; w: number }>();
  const shown = new Set(o.top ? m.links.slice(0, o.top) : m.links);
  for (const n of m.nodes) {
    const p = at.get(n)!;
    let c = p.a;
    for (const l of m.links.filter((x) => x.from === n).sort((a, b) => (a.to === n ? 1 : b.to === n ? -1 : key(n, a.to) - key(n, b.to)))) {
      start.set(l, [c, c + l.v * k]); c += l.v * k;
    }
    // Arrowheads share the arrival arc, each at least a readable width where there is room.
    const inn = m.links.filter((x) => x.to === n && shown.has(x)).sort((a, b) => (a.from === n ? -1 : b.from === n ? 1 : key(n, a.from) - key(n, b.from)));
    const room = p.b - p.mid, want = inn.map((l) => Math.max(l.v * k, (compact ? 7 : 9) / R));
    const sum = want.reduce((a, b) => a + b, 0), f = Math.min(1, room / sum), slack = Math.max(0, room - sum * f) / (inn.length || 1);
    c = p.mid;
    inn.forEach((l, i) => { const ww = want[i] * f; end.set(l, { t: c + slack / 2 + ww / 2, w: ww }); c += ww + slack; });
  }

  // ---- arrows
  let share = 0;
  const arrows = [...shown].sort((a, b) => Number(a.from.g !== a.to.g) - Number(b.from.g !== b.to.g) || b.v - a.v).map((l) => {
    share += l.v;
    const [s0, s1] = start.get(l)!, e = end.get(l)!, sm = (s0 + s1) / 2;
    const px = e.w * R;
    const headW = (l.from === l.to ? 0.72 : 1) * Math.min(R * 0.17, Math.max(px * 0.94, compact ? 6 : 8)), headL = Math.min(R * 0.2, Math.max(compact ? 13 : 19, headW * 1.25));
    const bodyW = Math.max(1.3, Math.min(l.v * k * R * 0.5, headW * 0.46));
    const rTip = R - 5, rBase = rTip - headL, rNeck = rBase + headL * 0.2;
    const hw = headW / 2 / rBase;
    let sep = Math.abs(sm - e.t) % TAU; if (sep > Math.PI) sep = TAU - sep;
    const kr = R * Math.max(0.1, 0.62 - 0.56 * (sep / Math.PI)), kr2 = Math.min(kr, rBase * 0.86);
    // One outline for shaft and head, so the arrow is a single even colour. The shaft follows a
    // centre line and tapers evenly to either side of it, so tight curves never pinch.
    const C0 = pt(sm, R), C1 = pt(sm, kr), C2 = pt(e.t, kr2), C3 = pt(e.t, rNeck), half0 = (l.v * k * R) / 2, half1 = bodyW / 2;
    const L: string[] = [], Rt: string[] = [], N = 32;
    for (let i = 1; i <= N; i++) {
      const u = i / N, q = 1 - u;
      const at1 = (a: number) => q * q * q * C0[a] + 3 * q * q * u * C1[a] + 3 * q * u * u * C2[a] + u * u * u * C3[a];
      const d1 = (a: number) => q * q * (C1[a] - C0[a]) + 2 * q * u * (C2[a] - C1[a]) + u * u * (C3[a] - C2[a]);
      const x = at1(0), y = at1(1), dx = d1(0), dy = d1(1), len = Math.hypot(dx, dy) || 1, hh = half1 + (half0 - half1) * Math.pow(q, 1.8);
      const nx = (dy / len) * hh, ny = (-dx / len) * hh;
      L.push(`${(x - nx).toFixed(1)} ${(y - ny).toFixed(1)}`); Rt.push(`${(x + nx).toFixed(1)} ${(y + ny).toFixed(1)}`);
    }
    // Leaving the ring inwards, the left-hand side is the clockwise end (s1); arriving, the
    // left-hand side is the anticlockwise barb.
    const d = `M${P(s0, R)}A${R} ${R} 0 0 1 ${P(s1, R)}L${Rt.join('L')}L${P(e.t - hw, rBase)}L${P(e.t, rTip)}L${P(e.t + hw, rBase)}L${L.reverse().join('L')}Z`;
    return `<g class="cl${l.from.g === l.to.g ? ' in' : ''}" data-l="${esc(l.id)}" data-a="${esc(l.from.id)}" data-b="${esc(l.to.id)}" fill="${css(l.from.g)}"><path d="${d}"/></g>`;
  }).join('');

  // ---- ring and names
  let lastLab = -9;
  const places = m.nodes.map((n) => {
    const p = at.get(n)!, c = centre(n), left = Math.cos(c) < 0, deg = (c * 180) / Math.PI;
    let lab = '';
    if (!compact && (c - lastLab) * (R + ring) > 13) {
      lastLab = c;
      lab = `<text class="cn-lab" transform="translate(${P(c, R + ring + 8)}) rotate(${(left ? deg + 180 : deg).toFixed(1)})" text-anchor="${left ? 'end' : 'start'}" dy=".34em">${esc(shorten(n.name))}</text>`;
    }
    return `<g class="cn" data-n="${esc(n.id)}" fill="${css(n.g)}">
      ${n.out ? `<path d="${band(p.a, p.mid, R + 1, R + ring)}"/>` : ''}${n.in ? `<path class="cn-in" d="${band(p.mid, p.b, R + 1, R + ring)}"/>` : ''}${lab}</g>`;
  }).join('');
  const govs = groups.filter((g) => compact || g !== FAR).map((g) => {
    const ns = m.nodes.filter((n) => n.g === g), c = (at.get(ns[0])!.a + at.get(ns[ns.length - 1])!.b) / 2;
    const cos = Math.cos(c), rl = R + ring + (compact ? 12 : labW + 14), [x, y] = pt(c, rl);
    const side = compact && Math.abs(cos) < 0.35 ? 'middle' : cos > 0 ? 'start' : 'end', open = o.canOpen(g);
    const word = g === FAR ? 'Other' : ns[0].group, wd = word.length * (g === FAR ? 7 : 10);
    // Keep the name inside the frame whichever side it hangs from.
    const lo = side === 'start' ? 8 : side === 'end' ? wd + 8 : wd / 2 + 8, hi = side === 'start' ? w - wd - 8 : side === 'end' ? w - 8 : w - wd / 2 - 8;
    const X = Math.max(lo, Math.min(hi, x)), Y = Math.max(20, Math.min(h - 12, y + 6));
    return `<text class="cg${g === FAR ? ' far' : ''}${open ? ' open' : ''}" data-g="${esc(g)}" ${open ? 'tabindex="0" role="button"' : ''} x="${X.toFixed(0)}" y="${Y.toFixed(0)}" text-anchor="${side}" fill="${css(g)}">${esc(word)}</text>`;
  }).join('');
  return {
    svg: `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Where people left from and where they arrived: ${fmt(m.total)} households"><g class="cls">${arrows}</g>${places}${govs}</svg>`,
    shown: shown.size, share: m.total ? share / m.total : 0,
  };
}
