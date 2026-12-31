import './styles.css';
import { Deck, MapView, WebMercatorViewport, FlyToInterpolator, LinearInterpolator } from '@deck.gl/core';
import { GeoJsonLayer } from '@deck.gl/layers';
import { PathStyleExtension } from '@deck.gl/extensions';
import type { AppData, CountryPayload, Arc, AggGov, AggDist } from './types';
import {
  loadData, aggGov, aggDist, selectedWeekIdxs, readTokens, makeScale, fmt, fmtK,
} from './data';
import type { RGB, Tokens } from './data';
import { timelineHTML, firstWeek, tenPeopleSVG, barsHTML } from './charts';
import { sankeySVG } from './sankey';
import { FlowOverlay, arrowWidth, legendArrowSVG } from './arrows';
import { districtFlows, planCircle, buildCircle, circleSVG } from './circle';
import type { CircleModel, CirclePlan } from './circle';
import type { ArrowSpec, LoopSpec, LabelSpec, Scene, Emph } from './arrows';

// ------------------------------------------------------------------ state ---
interface State {
  view: 'circle' | 'map';
  country: string;
  period: number;
  week: number | null;          // one week picked on the timeline; overrides period
  playing: boolean;
  level: 'gov' | 'dist';
  selGov: string | null;
  topN: number;                 // map arrows drawn: 10 | 20 | 0 (= all)
  topC: number;                 // circle arrows drawn: 25 | 50 | 0 (= all)
  hoverKey: string | null;      // flow / loop under the pointer (map or Sankey)
  pinKey: string | null;        // flow clicked on the map — stays highlighted
  hoverArea: string | null;     // area under the pointer (map or bar list) → polygon highlight
  listArea: string | null;      // area hovered in the list → also fades unrelated arrows
  animate: boolean;
}
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const state: State = {
  view: 'circle', country: '', period: 0, week: null, playing: false, level: 'gov', selGov: null, topN: 10, topC: 25,
  hoverKey: null, pinKey: null, hoverArea: null, listArea: null, animate: !reducedMotion,
};

const SEP = '\u0001';
const flowKey = (o: string, d: string) => o + SEP + d;
// Flow → everything recorded so far. Stock → latest round, never summed across rounds.
const defaultPeriod = (c: CountryPayload) => (c.metric_type === 'stock' ? c.weeks.length - 1 : 0);
const dashed = new PathStyleExtension({ dash: true });

let DATA: AppData;
let C: CountryPayload;
let curGov: AggGov | null = null;
let curDist: AggDist | null = null;
let tokens: Tokens = readTokens();
let deck: Deck<any>;
let overlay: FlowOverlay;
let viewState: any = { longitude: 47, latitude: 15.5, zoom: 5, pitch: 0, bearing: 0 };
let homeZoom = 5;                         // zoom of the country-fit view (anchors arrow growth)
let countryBox: [number, number, number, number] = [42, 12, 54, 19];   // full extent (pan limit)
let fitBox: [number, number, number, number] = countryBox;              // mainland (framing)
let userMoved = false;                    // has the person panned/zoomed since the last fit?
let scene: Omit<Scene, 'emph' | 'grow' | 'zoomK' | 'tokens' | 'animate'> = { arrows: [], loops: [], maxV: 1, maxLoop: 1, labels: [] };
let names: Record<string, string> = {};   // pcode → display name (govs + districts)

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rgba = (c: RGB, a = 255): [number, number, number, number] => [c[0], c[1], c[2], a];
const rgbCss = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;
const nameOf = (pc: string) => names[pc] || pc;

// Arrow colour = origin. The three largest origins over the WHOLE dataset get a fixed hue and
// everyone else is grey, so changing the period never repaints an area.
const rankCache = new Map<string, string[]>();
function mainOrigins(G = state.level === 'dist' ? state.selGov : null): string[] {
  const key = state.country + ':' + (G ?? '');
  if (!rankCache.has(key)) {
    const sum: Record<string, number> = {};
    for (const pw of C.perweek) {
      if (G) { for (const f of pw.dflows ?? []) if (f.dg === G) { const o = f.og === G ? f.od : f.og; sum[o] = (sum[o] || 0) + f.hh; } }
      else for (const f of pw.flows) sum[f.o] = (sum[f.o] || 0) + f.hh;
    }
    rankCache.set(key, Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([pc]) => pc));
  }
  return rankCache.get(key)!;
}
const originColor = (pc: string): RGB => tokens.origins[mainOrigins().indexOf(pc)] ?? tokens.originOther;

// Weeks on screen: the one picked on the timeline, otherwise the chosen period.
const shownWeeks = () => (state.week != null ? [state.week] : selectedWeekIdxs(C, state.period));

// While single weeks are shown, colour and width scales are fixed to the busiest week, so
// weeks can be compared with each other as they play.
const weekMaxCache = new Map<string, { dest: number; flow: number }>();
function weekMax() {
  const G = state.level === 'dist' ? state.selGov : null;
  const key = state.country + ':' + (G ?? '');
  if (!weekMaxCache.has(key)) {
    let dest = 1, flow = 1;
    for (const w of C.weeks) {
      const A = G ? aggDist(C, [w.i], G) : aggGov(C, [w.i]);
      const arcs = 'inflow' in A ? [...A.inflow, ...A.intern] : A.flows;
      const loops = 'inflow' in A ? A.internBubble : A.intern;
      dest = Math.max(dest, ...Object.values(A.dest));
      flow = Math.max(flow, ...arcs.map((f) => f.v), ...Object.values(loops));
    }
    weekMaxCache.set(key, { dest, flow });
  }
  return weekMaxCache.get(key)!;
}
const destMax = (dest: Record<string, number>) => (state.week != null ? weekMax().dest : Math.max(1, ...Object.values(dest)));

// -------------------------------------------------------------------- boot ---
init().catch((e) => {
  console.error(e);
  $('nowebgl').textContent = 'Failed to load data. ' + e.message;
  $('nowebgl').hidden = false;
});

async function init() {
  initTheme();
  DATA = await loadData();
  const labels = Object.keys(DATA.countries);
  state.country = (DATA.default && labels.includes(DATA.default)) ? DATA.default : labels[0];
  selectCountry(state.country);

  buildCountrySelector(labels);
  wireControls();

  if (!setupDeck()) return;
  fitCountry(false);
  render();
  document.fonts?.ready.then(() => drawOverlay());
  // Resizing re-frames the current level unless the person has moved the map themselves.
  let rz = 0;
  new ResizeObserver(() => {
    sizeOverlay(); deck.setProps({}); drawOverlay(); drawCircle();
    clearTimeout(rz);
    rz = window.setTimeout(() => { if (!userMoved) { state.level === 'dist' && state.selGov ? fitGov(state.selGov, false) : fitCountry(false); } }, 120);
  }).observe($('map'));
  if (state.animate) startAnim();
  // ?debug exposes internals for automated visual checks; no effect otherwise.
  if (new URLSearchParams(location.search).has('debug')) (window as any).__dm = { deck, state, get scene() { return scene; } };
}

function selectCountry(label: string) {
  state.country = label;
  C = DATA.countries[label];
  stopPlay();
  state.period = defaultPeriod(C); state.week = null;
  state.level = 'gov'; state.selGov = null;
  state.hoverKey = state.pinKey = state.hoverArea = state.listArea = null;
  names = {};
  for (const [pc, g] of Object.entries(C.gov)) names[pc] = g.name;
  for (const [pc, d] of Object.entries(C.dcent || {})) names[pc] = d.name;
  countryBox = bboxOf(C.geo);
  fitBox = bboxOf(C.geo, 0.01);
}

// ------------------------------------------------------------ deck setup ---
function setupDeck(): boolean {
  try {
    overlay = new FlowOverlay($<HTMLCanvasElement>('overlay'));
    sizeOverlay();
    deck = new Deck({
      canvas: 'deck',
      views: [new MapView({ repeat: false })],
      viewState,
      controller: {
        dragRotate: false, touchRotate: false, keyboard: false,
        doubleClickZoom: false,          // single click = select/drill; no double-click surprise
        scrollZoom: { speed: 0.006, smooth: true },
        inertia: 250,
      },
      parameters: { cullMode: 'none' } as any,
      onViewStateChange: ({ viewState: vs, interactionState: is }: any) => {
        if (is?.isDragging || is?.isZooming || is?.isPanning) userMoved = true;
        viewState = constrain(vs);
        deck.setProps({ viewState });
        hideTip();
        return viewState;
      },
      onAfterRender: () => drawOverlay(),
      onHover,
      getCursor: ({ isDragging }: any) => (isDragging ? 'grabbing' : cursor),
      layers: [],
    });
    return true;
  } catch (e) {
    console.error(e);
    $('nowebgl').hidden = false;
    return false;
  }
}

function sizeOverlay() {
  const el = $('map');
  overlay?.resize(el.clientWidth, el.clientHeight);
}

// --------------------------------------------------------- camera / zoom ---
// One consistent camera model everywhere: the country fit defines the zoom range
// (can't zoom out past ~1 level beyond it, or in beyond street-ish level), panning is
// kept around the country, every programmatic move animates the same way.
const MAX_ZOOM = 11;
function constrain(vs: any) {
  const minZoom = homeZoom - 0.8;
  const zoom = Math.max(minZoom, Math.min(MAX_ZOOM, vs.zoom));
  const [x0, y0, x1, y1] = countryBox;
  const padX = (x1 - x0) * 0.35, padY = (y1 - y0) * 0.35;
  return {
    ...vs, zoom, minZoom, maxZoom: MAX_ZOOM, pitch: 0, bearing: 0,
    longitude: Math.max(x0 - padX, Math.min(x1 + padX, vs.longitude)),
    latitude: Math.max(y0 - padY, Math.min(y1 + padY, vs.latitude)),
  };
}

// Bounding box of a FeatureCollection. With `minShare`, polygons smaller than that share
// of the total area (offshore islets) are ignored so the frame hugs the mainland.
function bboxOf(fc: { features: any[] }, minShare = 0): [number, number, number, number] {
  const rings: number[][][] = [];
  for (const f of fc.features) {
    const g = f.geometry;
    for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) rings.push(poly[0]);
  }
  const area = (r: number[][]) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a) / 2; };
  const areas = rings.map(area), total = areas.reduce((s, a) => s + a, 0);
  let mnx = 180, mny = 90, mxx = -180, mxy = -90;
  rings.forEach((r, i) => {
    if (areas[i] < total * minShare) return;
    for (const [x, y] of r) { mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mny = Math.min(mny, y); mxy = Math.max(mxy, y); }
  });
  return [mnx, mny, mxx, mxy];
}

function fitView(b: [number, number, number, number], animate: boolean, pad = 40) {
  const el = $('map'); const w = el.clientWidth || 800, h = el.clientHeight || 600;
  const vp = new WebMercatorViewport({ width: w, height: h });
  // Leave room for the floating map controls (crumb/tools on top, legend at the bottom).
  const legendH = ($('legendBox') as HTMLDetailsElement).open ? $('legendBox').offsetHeight : 40;
  const padding = {
    top: Math.min(60, h * 0.1) + pad * 0.4,
    bottom: Math.min(legendH + 48, h * 0.28) + pad * 0.3,
    left: Math.min(pad, w * 0.03), right: Math.min(pad + 40, w * 0.03 + (w < 600 ? 0 : 30)),
  };
  const { longitude, latitude, zoom } = vp.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding });
  return { longitude, latitude, zoom: Math.min(zoom, 9.5), animate };
}
function flyTo(target: { longitude: number; latitude: number; zoom: number }, animate = true, ms = 800) {
  userMoved = false;
  viewState = constrain({
    ...viewState, ...target,
    transitionDuration: animate && !reducedMotion ? ms : 0,
    transitionInterpolator: animate && !reducedMotion ? new FlyToInterpolator({ speed: 1.8 }) : undefined,
  });
  deck?.setProps({ viewState });
}
function fitCountry(animate = true) {
  const t = fitView(fitBox, animate, 24);
  homeZoom = t.zoom;
  flyTo(t, animate);
}
function fitGov(g: string, animate = true) {
  if (!C.dgeo?.[g]) return;
  // Frame the districts where people arrived (2%+ of arrivals over the whole dataset); a
  // governorate with none is framed whole, ignoring offshore islets.
  const got = aggDist(C, C.weeks.map((w) => w.i), g);
  const busy = C.dgeo[g].features.filter((f) => got.total > 0 && (got.dest[f.properties.pc] || 0) >= got.total * 0.02);
  const bb = bboxOf(busy.length ? { features: busy } : C.dgeo[g], 0.01);
  const [x0, y0, x1, y1] = bb; const dx = (x1 - x0) * 0.2, dy = (y1 - y0) * 0.2;
  flyTo(fitView([x0 - dx, y0 - dy, x1 + dx, y1 + dy], animate, 36), animate);
}
function fitCurrent() { state.level === 'dist' && state.selGov ? fitGov(state.selGov) : fitCountry(); }
function zoomBy(delta: number) {
  userMoved = true;
  viewState = constrain({
    ...viewState, zoom: viewState.zoom + delta,
    transitionDuration: reducedMotion ? 0 : 280, transitionInterpolator: new LinearInterpolator(['zoom']),
  });
  deck.setProps({ viewState });
}
// Arrows grow gently as you zoom in (and shrink a little zooming out) so they stay in
// proportion with the map without ever becoming blobs or hairlines.
const zoomK = () => Math.max(0.78, Math.min(1.9, Math.pow(2, (viewState.zoom - homeZoom) * 0.3)));

// ------------------------------------------------------------ navigation ---
function drill(pc: string) {
  if (!C.dgeo?.[pc]) return;
  state.level = 'dist'; state.selGov = pc;
  state.hoverKey = state.pinKey = state.hoverArea = state.listArea = null;
  hideTip();
  $('rail').scrollTop = 0;                 // the headline changes with the area
  fitGov(pc);
  render();
}
function goUp() {
  if (state.level !== 'dist') return;
  state.level = 'gov'; state.selGov = null;
  state.hoverKey = state.pinKey = state.hoverArea = state.listArea = null;
  hideTip();
  fitCountry();
  render();
}

// ---------------------------------------------------------------- render ---
let lastSig = '', growStart = 0;        // arrows draw themselves in whenever the selection changes
function render() {
  C = DATA.countries[state.country];
  tokens = readTokens();
  const idxs = shownWeeks();
  const sig = [state.country, state.level, state.selGov, state.period, state.week, state.topN].join('|');
  if (sig !== lastSig) { lastSig = sig; growStart = performance.now(); }
  if (state.level === 'gov') buildGov(idxs); else buildDist(idxs);
  deck.setProps({ layers: mapLayers() });
  updatePanels(new Set(idxs));
  updateChrome();
  drawOverlay();
  drawCircle();
}

// Build the arrow / loop / label scene for the governorate view.
function buildGov(idxs: number[]) {
  const A = aggGov(C, idxs); curGov = A; curDist = null;
  const flows = state.topN ? A.flows.slice(0, state.topN) : A.flows;
  const loops: LoopSpec[] = Object.entries(A.intern).map(([pc, v]) => {
    const g = C.gov[pc]; return g?.lon != null ? { key: flowKey(pc, pc), pos: [g.lon, g.lat!] as [number, number], v, color: [0, 0, 0] as RGB } : null;
  }).filter(Boolean) as LoopSpec[];
  loops.forEach((l) => { l.color = originColor(l.key.split(SEP)[0]); });

  const maxDest = Math.max(1, ...Object.values(A.dest));
  const ranked = Object.entries(A.dest).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([pc]) => pc);
  const labels: LabelSpec[] = Object.entries(C.gov).filter(([, g]) => g.lon != null).map(([pc, g]) => {
    const v = A.dest[pc] || 0, r = ranked.indexOf(pc);
    return {
      text: g.name, pos: [g.lon!, g.lat!] as [number, number],
      sub: r >= 0 && r < 5 ? fmtK(v) : undefined,
      rank: v <= 0 ? 1 : 10 + v / maxDest,
      cls: v <= 0 ? 'faint' : r < 3 ? 'big' : 'norm',
    } as LabelSpec;
  });

  const maxLoop = Math.max(1, ...loops.map((l) => l.v));
  const maxFlow = Math.max(1, ...flows.map((f) => f.v));
  scene = {
    arrows: flows.map((f) => toArrow(f)),
    loops, labels,
    ...scaleMax(Math.max(maxFlow, maxLoop), maxLoop),
  };
}

function buildDist(idxs: number[]) {
  const G = state.selGov!;
  const A = aggDist(C, idxs, G); curDist = A; curGov = null;
  const intern = state.topN ? A.intern.slice(0, state.topN) : A.intern;
  const inflow = A.inflow.slice(0, 6);
  const loops: LoopSpec[] = Object.entries(A.internBubble).map(([pc, v]) => {
    const d = C.dcent?.[pc]; return d ? { key: flowKey(pc, pc), pos: [d.lon, d.lat] as [number, number], v, color: [0, 0, 0] as RGB } : null;
  }).filter(Boolean) as LoopSpec[];
  loops.forEach((l) => { l.color = originColor(l.key.split(SEP)[0]); });

  const maxDest = Math.max(1, ...Object.values(A.dest));
  const ranked = Object.entries(A.dest).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([pc]) => pc);
  const labels: LabelSpec[] = [];
  for (const [pc, dc] of Object.entries(C.dcent || {})) {
    if (dc.g !== G) continue;
    const v = A.dest[pc] || 0, r = ranked.indexOf(pc);
    labels.push({
      text: dc.name, pos: [dc.lon, dc.lat], sub: r >= 0 && r < 4 ? fmtK(v) : undefined,
      rank: v <= 0 ? 1 : 10 + v / maxDest, cls: v <= 0 ? 'faint' : r < 3 ? 'big' : 'norm',
    });
  }
  for (const [pc, g] of Object.entries(C.gov)) {
    if (pc === G || g.lon == null) continue;
    labels.push({ text: g.name, pos: [g.lon, g.lat!], rank: 0, cls: 'ctx' });
  }
  const all = [...inflow, ...intern];
  const maxLoop = Math.max(1, ...loops.map((l) => l.v));
  scene = {
    // Inflow from other governorates is context: drawn slimmer and lighter than the
    // district-to-district routes that are the subject of this view.
    arrows: [...inflow.map((f) => ({ ...toArrow(f), secondary: true })), ...intern.map((f) => toArrow(f))],
    loops, labels,
    ...scaleMax(Math.max(1, ...all.map((f) => f.v), maxLoop), maxLoop),
  };
}
const scaleMax = (maxV: number, maxLoop: number) => (state.week != null ? { maxV: weekMax().flow, maxLoop: weekMax().flow } : { maxV, maxLoop });
const toArrow = (f: Arc): ArrowSpec => ({ key: flowKey(f.oPc, f.dPc), o: f.o, d: f.d, v: f.v, color: originColor(f.oPc) });

// Which arrows to emphasise: a focused flow wins; otherwise an area hovered in the list
// keeps the arrows that start or end there and fades the rest. (Hovering areas on the map
// itself only highlights the polygon, so arrows don't flicker as the pointer moves.)
function emph(key: string): Emph {
  const focus = state.pinKey ?? state.hoverKey;
  if (focus) return key === focus ? 'on' : 'dim';
  if (state.listArea) {
    const [o, d] = key.split(SEP);
    const touches = o === state.listArea || d === state.listArea;
    return touches ? 'norm' : (areaHasFlows(state.listArea) ? 'dim' : 'norm');
  }
  return 'norm';
}
function areaHasFlows(pc: string) {
  return scene.arrows.some((a) => a.key.split(SEP).includes(pc)) || scene.loops.some((l) => l.key.startsWith(pc + SEP));
}

const growAt = (t: number) => {
  if (!state.animate) return 1;
  const u = Math.max(0, Math.min(1, (t - growStart) / 750));
  return 1 - Math.pow(1 - u, 3);
};
let lastT = 0;
function drawOverlay(t = lastT) {
  if (showCircle() || !deck || !overlay || !(deck as any).isInitialized) return;   // deck asserts before its first frame
  const vp = deck.getViewports()[0] as any;
  if (!vp) return;
  lastT = t;
  // Floating boxes at the bottom of the map: place names stay clear of them.
  overlay.avoid = [$('legendBox'), $('showBox')].map((e) => [e.offsetLeft, e.offsetTop, e.offsetLeft + e.offsetWidth, e.offsetTop + e.offsetHeight]);
  overlay.draw(vp, { ...scene, emph, zoomK: zoomK(), tokens, animate: state.animate, grow: growAt(t) }, t);
}

let animId = 0;
function startAnim() {
  cancelAnimationFrame(animId);
  const loop = (t: number) => { if (!document.hidden) drawOverlay(t); animId = requestAnimationFrame(loop); };
  animId = requestAnimationFrame(loop);
}
function stopAnim() { cancelAnimationFrame(animId); animId = 0; drawOverlay(); }

// ------------------------------------------------------------ map layers ---
function featIndex(fc: { features: any[] }, pc: string | null) {
  if (!pc) return -1;
  return fc.features.findIndex((f) => f.properties.pc === pc);
}
function mapLayers() {
  const hl = tokens.dark ? [255, 255, 255, 46] : [255, 255, 255, 70];
  if (state.level === 'gov' && curGov) {
    const A = curGov;
    const scale = makeScale(destMax(A.dest), tokens.ramp);
    return [
      // soft coastline around the whole country, under the fills
      new GeoJsonLayer({
        id: 'gov-halo', data: C.geo as any, pickable: false, stroked: true, filled: false,
        getLineColor: rgba(tokens.coast, tokens.dark ? 120 : 150), lineWidthUnits: 'pixels', getLineWidth: 7, lineJointRounded: true,
        updateTriggers: { getLineColor: [tokens] },
      }),
      new GeoJsonLayer({
        id: 'gov-choropleth', data: C.geo as any, pickable: true, stroked: true, filled: true,
        highlightedObjectIndex: featIndex(C.geo, state.hoverArea), highlightColor: hl as any,
        getFillColor: (f: any) => rgba(A.dest[f.properties.pc] > 0 ? scale(A.dest[f.properties.pc]) : tokens.land, 255),
        transitions: { getFillColor: reducedMotion ? 0 : 450 },
        getLineColor: rgba(tokens.stroke, 255), lineWidthUnits: 'pixels', getLineWidth: 1.2,
        updateTriggers: { getFillColor: [state.country, state.period, state.week, tokens] },
      }),
    ];
  }
  const G = state.selGov!, A = curDist!;
  const dgeo = C.dgeo?.[G] || { type: 'FeatureCollection', features: [] };
  const neighbors = neighborsFor(G);
  const scale = makeScale(destMax(A.dest), tokens.ramp);
  return [
    new GeoJsonLayer({
      id: 'dist-neighbors', data: neighbors, pickable: true, stroked: true, filled: true,
      highlightedObjectIndex: featIndex(neighbors, state.hoverArea), highlightColor: [28, 171, 226, 50],
      getFillColor: rgba(tokens.landFar, 255), getLineColor: rgba(tokens.stroke, 220),
      lineWidthUnits: 'pixels', getLineWidth: 1,
      updateTriggers: { getFillColor: [tokens], getLineColor: [tokens] },
    }),
    // district lines of the surrounding governorates, dashed so they read as context
    new GeoJsonLayer({
      id: 'dist-context', data: contextDistricts(G), pickable: false, stroked: true, filled: false,
      getLineColor: rgba(tokens.ink2, tokens.dark ? 60 : 45), lineWidthUnits: 'pixels', getLineWidth: 1.1,
      getDashArray: [5, 3], dashJustified: true, extensions: [dashed],
      updateTriggers: { getLineColor: [tokens] },
    } as any),
    // governorate borders on top of the dashed district lines
    new GeoJsonLayer({
      id: 'dist-neighbor-outline', data: neighbors, pickable: false, stroked: true, filled: false,
      getLineColor: rgba(tokens.ink2, tokens.dark ? 100 : 85), lineWidthUnits: 'pixels', getLineWidth: 1.4,
      updateTriggers: { getLineColor: [tokens] },
    }),
    // land base for the drilled governorate, so districts without data aren't holes
    new GeoJsonLayer({
      id: 'dist-base', data: govFeature(G), pickable: false, stroked: false, filled: true,
      getFillColor: rgba(tokens.land, 255), updateTriggers: { getFillColor: [tokens] },
    }),
    new GeoJsonLayer({
      id: 'dist-choropleth', data: dgeo as any, pickable: true, stroked: true, filled: true,
      highlightedObjectIndex: featIndex(dgeo, state.hoverArea), highlightColor: hl as any,
      getFillColor: (f: any) => rgba(A.dest[f.properties.pc] > 0 ? scale(A.dest[f.properties.pc]) : tokens.land, 255),
        transitions: { getFillColor: reducedMotion ? 0 : 450 },
      getLineColor: rgba(tokens.stroke, 250), lineWidthUnits: 'pixels', getLineWidth: 1.1,
      updateTriggers: { getFillColor: [state.country, G, state.period, state.week, tokens] },
    }),
    // crisp outline of the drilled governorate
    new GeoJsonLayer({
      id: 'dist-outline', data: govFeature(G), pickable: false, stroked: true, filled: false,
      getLineColor: rgba(tokens.ink2, 200), lineWidthUnits: 'pixels', getLineWidth: 2,
      updateTriggers: { getLineColor: [tokens] },
    }),
  ];
}
// Stable FeatureCollections per country+gov so hover-driven layer rebuilds keep the same
// data reference and deck.gl skips re-parsing.
const fcCache = new Map<string, any>();
function contextDistricts(G: string) {
  const key = C.iso + ':' + state.country + ':d:' + G;
  if (!fcCache.has(key)) fcCache.set(key, { type: 'FeatureCollection', features: (C.adm2?.features ?? []).filter((f) => f.properties.g !== G) });
  return fcCache.get(key);
}
function neighborsFor(G: string) {
  const key = C.iso + ':' + state.country + ':n:' + G;
  if (!fcCache.has(key)) fcCache.set(key, { type: 'FeatureCollection', features: C.geo.features.filter((f) => f.properties.pc !== G) });
  return fcCache.get(key);
}
function govFeature(G: string) {
  const key = C.iso + ':' + state.country + ':g:' + G;
  if (!fcCache.has(key)) fcCache.set(key, { type: 'FeatureCollection', features: C.geo.features.filter((f) => f.properties.pc === G) });
  return fcCache.get(key);
}
function refreshHighlights() {
  deck.setProps({ layers: mapLayers() });
  syncSankey(); syncBars();
  drawOverlay();
}

// ---------------------------------------------------------- interactions ---
let cursor = 'grab';
function onHover(info: any) {
  if (showCircle()) return;
  const { x, y } = info;
  if (x == null || x < 0) { setHover(null, null); hideTip(); cursor = 'grab'; return; }

  // Arrows sit visually above areas, so they win the pick.
  const key = overlay.hit(x, y);
  if (key) {
    setHover(key, null);
    showTip(flowTip(key), info);
    cursor = 'pointer';
    return;
  }
  const o = info.object, id: string | undefined = info.layer?.id;
  const pc: string | undefined = o?.properties?.pc;
  setHover(null, pc ?? null);
  if (!pc) { hideTip(); cursor = 'grab'; return; }
  if (id === 'dist-neighbors') {
    showTip(`<b>${o.properties.name}</b>${C.dgeo?.[pc] ? '<div class="tip-hint">Click to view its districts</div>' : ''}`, info);
    cursor = C.dgeo?.[pc] ? 'pointer' : 'grab';
  } else {
    showTip(areaTip(pc, o.properties.name), info);
    cursor = state.level === 'gov' && C.dgeo?.[pc] ? 'pointer' : 'grab';
  }
}
function setHover(key: string | null, area: string | null) {
  if (key === state.hoverKey && area === state.hoverArea) return;
  state.hoverKey = key; state.hoverArea = area;
  refreshHighlights();
}

// Clicks are detected from raw pointer events (press + release within a few px) rather
// than deck's gesture recogniser, so a click behaves the same with mouse, pen or touch and
// never fires at the end of a drag.
function wireMapClicks() {
  const el = $('map');
  let down: { x: number; y: number; t: number; id: number } | null = null;
  el.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.mapbox, .maptools')) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
  });
  el.addEventListener('pointerup', (e) => {
    const d = down; down = null;
    if (!d || d.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 700) return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const picked: any = deck.pickObject({ x, y, radius: 2 }) || {};
    onClick({ ...picked, x, y });
  });
}

function onClick(info: any) {
  const { x, y } = info;
  if (x == null) return;
  const key = overlay.hit(x, y);
  if (key) {                                       // click an arrow → pin / unpin it
    state.pinKey = state.pinKey === key ? null : key;
    refreshHighlights();
    // Touch screens have no hover, so a tap also opens the details.
    if (state.pinKey) showTip(flowTip(key), info); else hideTip();
    return;
  }
  if (state.pinKey) { state.pinKey = null; refreshHighlights(); }
  const pc: string | undefined = info.object?.properties?.pc;
  const id: string | undefined = info.layer?.id;
  if (!pc) {                                       // empty map → back to the whole country
    if (state.level === 'dist') goUp(); else fitCountry();
    return;
  }
  if (state.level === 'gov' || id === 'dist-neighbors') drill(pc);
}

function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.key === 'Escape') {
    if (circlePin) { circlePin = null; focusCircle(null); hideTip(); }
    else if (state.pinKey) { state.pinKey = null; refreshHighlights(); } else if (state.week != null) setWeek(null); else goUp();
  } else if (showCircle()) return;
  else if (e.key === '+' || e.key === '=') zoomBy(1);
  else if (e.key === '-' || e.key === '_') zoomBy(-1);
  else if (e.key === '0') fitCurrent();
}

// --------------------------------------------------------------- tooltip ---
function showTip(html: string, info: any) {
  const tip = $('tip');
  tip.innerHTML = html;
  tip.classList.add('on'); tip.setAttribute('aria-hidden', 'false');
  const r = $('map').getBoundingClientRect();
  const cx = r.left + info.x, cy = r.top + info.y;
  const tw = tip.offsetWidth, th = tip.offsetHeight, pad = 16;
  let left = cx + pad, top = cy + pad;
  if (left + tw > window.innerWidth - 8) left = cx - tw - pad;
  if (top + th > window.innerHeight - 8) top = cy - th - pad;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.max(8, top) + 'px';
}
function hideTip() { const tip = $('tip'); tip.classList.remove('on'); tip.setAttribute('aria-hidden', 'true'); }

// People: 'reported' when the source publishes individuals, otherwise an estimate from households.
const reported = () => C.people_basis === 'reported';
const approx = () => (reported() ? '' : '≈');
const people = (v: number) => (C.hh_to_people > 1 ? `<span class="tip-ppl">${approx()}${approx() ? ' ' : ''}${fmtK(v * C.hh_to_people)} people</span>` : '');
function flowTip(key: string): string {
  const [o, d] = key.split(SEP);
  const v = o === d
    ? (curGov ? curGov.intern[o] : curDist?.internBubble[o]) || 0
    : scene.arrows.find((a) => a.key === key)?.v || 0;
  const total = curGov?.total ?? curDist?.total ?? 0;
  const share = total > 0 ? `<span class="tip-share">${Math.max(1, Math.round((v / total) * 100))}% of all movement</span>` : '';
  const route = o === d ? `${nameOf(o)} <span class="tip-arw">↻</span> within area` : `${nameOf(o)} <span class="tip-arw">→</span> ${nameOf(d)}`;
  const sw = `<i class="tip-sw" style="background:${rgbCss(originColor(o))}"></i>`;
  return `<div class="tip-hd">${sw}<b>${route}</b></div>
    <div class="tip-big"><span class="tv">${fmt(v)}</span> ${C.unit}</div>
    <div class="tip-meta">${people(v)}${share}</div>
    <div class="tip-hint">${state.pinKey === key ? 'Click again to release' : 'Click to keep highlighted'}</div>`;
}

// Area tooltip: arrivals, within-area moves and where people came from.
function areaTip(pc: string, nm: string): string {
  let arrivals = 0, within = 0, origins: { pc: string; v: number }[] = [];
  if (state.level === 'gov' && curGov) {
    arrivals = curGov.dest[pc] || 0; within = curGov.intern[pc] || 0;
    origins = curGov.flows.filter((f) => f.dPc === pc).map((f) => ({ pc: f.oPc, v: f.v }));
  } else if (curDist) {
    arrivals = curDist.dest[pc] || 0; within = curDist.internBubble[pc] || 0;
    origins = [...curDist.inflow.filter((f) => f.dPc === pc), ...curDist.intern.filter((f) => f.dPc === pc)]
      .map((f) => ({ pc: f.oPc, v: f.v }));
  }
  origins = origins.sort((a, b) => b.v - a.v).slice(0, 3);
  const rows = [
    within > 0 ? `<div class="tip-row"><span>↻ within area</span><b>${fmtK(within)}</b></div>` : '',
    ...origins.map((f) => `<div class="tip-row"><span><i class="tip-dot" style="background:${rgbCss(originColor(f.pc))}"></i>from ${nameOf(f.pc)}</span><b>${fmtK(f.v)}</b></div>`),
  ].join('');
  const drillHint = state.level === 'gov' && C.dgeo?.[pc] ? '<div class="tip-hint">Click to view its districts</div>' : '';
  return `<div class="tip-hd"><b>${nm}</b></div>
    <div class="tip-big"><span class="tv">${fmt(arrivals)}</span> ${C.unit} arrived</div>
    <div class="tip-meta">${people(arrivals)}</div>
    ${rows ? `<div class="tip-sec">Where they came from</div>${rows}` : ''}${drillHint}`;
}

// ---------------------------------------------------------------- circle ---
const narrow = window.matchMedia('(max-width: 1240px)');
const syncLegend = () => { ($('legendBox') as HTMLDetailsElement).open = !narrow.matches; };
const hasCircle = () => C.metric_type === 'flow' && C.perweek.some((p) => p.dflows?.length);
const showCircle = () => state.view === 'circle' && hasCircle();
let circle: CircleModel = { nodes: [], links: [], total: 0 };
let circlePin: string | null = null;       // arrow clicked in the circle — stays highlighted
const planCache = new Map<string, CirclePlan>();
// Origins keep their map colours; other governorates on the ring get two extra hues.
function ringColor(g: string): RGB {
  const main = mainOrigins(null);
  if (main.includes(g)) return tokens.origins[main.indexOf(g)];
  const extra = (planCache.get(state.country + ':false:')?.groups ?? []).filter((x) => !main.includes(x));
  return tokens.ringExtra[extra.indexOf(g)] ?? tokens.originOther;
}
function drawCircle() {
  const el = $('circle'), on = showCircle();
  el.hidden = !on;
  $('map').classList.toggle('is-circle', on);
  $('flowCard').hidden = on;               // the circle already shows every route
  if (!on) return;
  const w = el.clientWidth, h = el.clientHeight, compact = Math.min(w, h) < 520;
  if (!w || !h) return;
  const G = state.level === 'dist' ? state.selGov : null;
  const plan = (c: boolean, g: string | null) => {
    const k = `${state.country}:${c}:${g ?? ''}`;
    if (!planCache.has(k)) planCache.set(k, planCircle(C, g, c));
    return planCache.get(k)!;
  };
  plan(false, null);
  circlePin = null;
  circle = buildCircle(districtFlows(C, shownWeeks(), G), plan(compact, G), nameOf);
  if (circle.total <= 0) { el.innerHTML = '<p class="circle-none">No movement recorded in this selection.</p>'; $('routesShown').textContent = ''; return; }
  const r = circleSVG(circle, { w, h, compact, top: state.topC, color: ringColor, canOpen: (g) => !G && !!C.dgeo?.[g] });
  el.innerHTML = r.svg;
  $('routesShown').textContent = r.shown < circle.links.length ? `${Math.floor(r.share * 100)}% of movement shown` : `All ${r.shown} routes`;
}
function focusCircle(match: ((d: DOMStringMap) => boolean) | null) {
  const svg = $('circle').querySelector('svg'); if (!svg) return;
  svg.classList.toggle('focus', !!match);
  svg.querySelectorAll<SVGGElement>('.cl').forEach((g) => g.classList.toggle('on', !!match?.(g.dataset)));
}
// An area hovered in the arrivals list shows the arrows that end there.
function listFocus(pc: string | null) {
  if (!showCircle()) return;
  focusCircle(pc ? (d) => { const l = circle.links.find((x) => x.id === d.l)!; return l.to.id === pc || (state.level === 'gov' && l.to.g === pc); } : null);
}
function wireCircle() {
  const el = $('circle');
  // The map lies underneath: keep its drag, zoom and click handling out of the circle.
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'wheel', 'touchstart', 'touchmove']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  const part = (e: Event) => {
    const t = e.target as Element;
    const l = t.closest<SVGGElement>('.cl')?.dataset.l, n = t.closest<SVGGElement>('.cn')?.dataset.n, g = t.closest<SVGGElement>('.cg')?.dataset.g;
    return { l: circle.links.find((x) => x.id === l), n: circle.nodes.find((x) => x.id === n), g };
  };
  const pinned = () => { focusCircle(circlePin ? (d) => d.l === circlePin : null); };
  const inGov = (g: string) => (d: DOMStringMap) => { const l = circle.links.find((x) => x.id === d.l)!; return l.from.g === g || l.to.g === g; };
  const hover = (e: PointerEvent | MouseEvent) => {
    const r = $('map').getBoundingClientRect(), at = { x: e.clientX - r.left, y: e.clientY - r.top }, { l, n, g } = part(e);
    if (l) {
      if (!circlePin) focusCircle((d) => d.l === l.id);
      const full = (x: typeof l.from) => (x.name === x.group ? x.name : `${x.name}, ${x.group}`);
      showTip(`<div class="tip-hd"><i class="tip-sw" style="background:${rgbCss(ringColor(l.from.g))}"></i><b>${l.from === l.to ? `Within ${full(l.from)}` : `${full(l.from)} <span class="tip-arw">→</span> ${full(l.to)}`}</b></div>
        <div class="tip-big"><span class="tv">${fmt(l.v)}</span> ${C.unit}</div>
        <div class="tip-meta">${people(l.v)}<span>${Math.max(1, Math.round((l.v / circle.total) * 100))}% of all movement</span></div>
        <div class="tip-hint">${circlePin === l.id ? 'Click again to release' : 'Click to keep highlighted'}</div>`, at);
    } else if (n) {
      if (!circlePin) focusCircle((d) => d.a === n.id || d.b === n.id);
      showTip(`<div class="tip-hd"><b>${n.name === n.group ? n.name : `${n.name}, ${n.group}`}</b></div>
        <div class="tip-row"><span>${C.unit} left</span><b>${fmt(n.out)}</b></div><div class="tip-row"><span>${C.unit} arrived</span><b>${fmt(n.in)}</b></div>`, at);
    } else if (g) {
      if (!circlePin) focusCircle(inGov(g));
      hideTip();
    } else { pinned(); hideTip(); }
  };
  el.addEventListener('pointermove', hover);
  el.addEventListener('pointerleave', () => { pinned(); hideTip(); });
  const open = (g?: string) => { if (g && state.level === 'gov' && C.dgeo?.[g]) { drill(g); return true; } return false; };
  el.addEventListener('click', (e) => {
    const { l, g } = part(e);
    if (open(g)) return;
    circlePin = l && circlePin !== l.id ? l.id : null;
    pinned(); if (l) hover(e);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { if (open(part(e).g)) e.preventDefault(); } });
}

// ---------------------------------------------------------------- panels ---
function updatePanels(selSet: Set<number>) {
  const mult = C.hh_to_people;
  let total: number, conflict = 0;
  let barItems: { pc: string; name: string; value: number; drill: boolean }[];
  let pairs: { oPc: string; dPc: string; v: number; key: string }[];   // key = matching map arrow, if any
  let split: { v: number; cls: string; text: string }[];
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const selfPairs = (r: Record<string, number>) => Object.entries(r).map(([pc, v]) => ({ oPc: pc, dPc: pc, v, key: flowKey(pc, pc) }));
  const keyed = (r: Arc[]) => r.map((f) => ({ ...f, key: flowKey(f.oPc, f.dPc) }));

  if (state.level === 'gov' && curGov) {
    const A = curGov;
    total = A.total;
    conflict = Object.entries(A.reasons).filter(([k]) => /conflict/i.test(k)).reduce((s, [, v]) => s + v, 0);
    barItems = Object.entries(A.dest).map(([pc, v]) => ({ pc, name: nameOf(pc), value: v, drill: !!C.dgeo?.[pc] }));
    pairs = [...keyed(A.flows), ...selfPairs(A.intern)];
    split = [
      { v: sum(A.intern), cls: 'near', text: 'stayed in their own governorate' },
      { v: A.flows.reduce((s, f) => s + f.v, 0), cls: 'far', text: 'moved to another governorate' },
    ];
  } else {
    const A = curDist!;
    total = A.total;
    barItems = Object.entries(A.dest).map(([pc, v]) => ({ pc, name: nameOf(pc), value: v, drill: false }));
    pairs = [...A.inflowTo.map((f) => ({ ...f, key: '' })), ...keyed(A.intern), ...selfPairs(A.internBubble)];
    split = [
      { v: sum(A.internBubble), cls: 'near', text: 'stayed in their own district' },
      { v: A.intern.reduce((s, f) => s + f.v, 0), cls: 'mid', text: `moved between districts of ${nameOf(state.selGov!)}` },
      { v: A.inflow.reduce((s, f) => s + f.v, 0), cls: 'far', text: 'came from another governorate' },
    ];
  }
  const areasActive = barItems.filter((d) => d.value > 0).length;
  const flow = C.metric_type === 'flow';
  const splitTotal = split.reduce((s, p) => s + p.v, 0);
  const pct = (v: number, of: number) => { const x = (v / of) * 100; return x > 0 && x < 1 ? '&lt;1%' : x > 99 && x < 100 ? '&gt;99%' : `${Math.round(x)}%`; };

  // Headline: people first, in one plain sentence, then how far they went.
  const where = state.level === 'gov' ? (flow ? 'displaced from their homes' : 'living in displacement') : `displaced to or within ${nameOf(state.selGov!)}`;
  $('hero').innerHTML = `
    <div class="hero-when">${rangeText()}</div>
    <div class="hero-num">${mult > 1 ? approx() : ''}${fmtK(total * mult)}</div>
    <div class="hero-what">people ${where}</div>
    <div class="hero-sub">${mult > 1 ? `${fmt(total)} ${C.unit} · ${reported() ? 'people as published by IOM' : `people estimated at ${mult} per household`}` : ''}${conflict > 0 ? `<br>${pct(conflict, total)} because of conflict` : ''}</div>
    ${splitTotal > 0 ? `<div class="hero-ten"><div class="hero-cap">Of every 10 people</div>${tenPeopleSVG(split)}
      <ul>${split.filter((p) => p.v > 0).map((p) => `<li class="${p.cls}"><b>${pct(p.v, splitTotal)}</b> ${p.text}</li>`).join('')}</ul></div>` : ''}`;

  // Main origin and main destination.
  const left: Record<string, number> = {};
  for (const p of pairs) left[p.oPc] = (left[p.oPc] || 0) + p.v;
  const from = Object.entries(left).sort((a, b) => b[1] - a[1])[0];
  const to = [...barItems].sort((a, b) => b.value - a.value)[0];
  const pairTotal = pairs.reduce((s, p) => s + p.v, 0);
  $('facts').innerHTML = from && to && total > 0 ? `
    <div class="fact"><span class="fact-k">Most left from</span><b>${nameOf(from[0])}</b><span class="fact-v"><i style="background:${rgbCss(showCircle() ? ringColor(C.dcent?.[from[0]]?.g ?? from[0]) : originColor(from[0]))}"></i>${pct(from[1], pairTotal)} of departures</span></div>
    <div class="fact"><span class="fact-k">Most arrived in</span><b>${to.name}</b><span class="fact-v">${pct(to.value, total)} of arrivals</span></div>` : '';

  $('flows').innerHTML = sankeySVG(pairs, { unit: C.unit, mainOrigins: mainOrigins(), nameOf, color: (pc) => rgbCss(pc ? originColor(pc) : tokens.originOther) });
  wireSankey();

  const partial = lastWeekPartial();
  const tl = $('trend');
  tl.innerHTML = timelineHTML(C, selSet, partial);
  const n = C.weeks.length, cur = state.week ?? n - 1;
  tl.setAttribute('aria-valuemin', String(firstWeek(C))); tl.setAttribute('aria-valuemax', String(n - 1)); tl.setAttribute('aria-valuenow', String(cur));
  tl.setAttribute('aria-valuetext', state.week != null ? `${C.weeks[cur].label}: ${fmt(C.perweek[cur].total)} ${C.unit}` : `${rangeText()}: ${selSet.size} weeks`);
  $('bars').innerHTML = barsHTML(barItems, mult, reported() ? '' : '~');
  wireBars();
  $('barsSub').textContent = `${C.unit}${areasActive > 8 ? ` · top 8 of ${areasActive}` : ''}`;
  $('trendSub').textContent = `${C.unit} ${flow ? 'per week, nationwide' : 'per round'}${partial ? ' · striped = week not complete' : ''}`;
}

// The last week is unfinished if the data was built before that week ended.
const lastWeekPartial = () => C.metric_type === 'flow' && (C.data_to ? C.data_to < C.weeks[C.weeks.length - 1].end : DATA.generated <= C.weeks[C.weeks.length - 1].end);
const dayMon = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep');
function rangeText() {
  const idxs = shownWeeks();
  // Name the dates that have data: not the empty weeks before it, nor days still to come.
  const a = C.weeks[state.week == null && idxs.length > 1 ? Math.max(idxs[0], firstWeek(C)) : idxs[0]], z = C.weeks[idxs[idxs.length - 1]];
  if (!a || !z) return '';
  const end = C.data_to && C.data_to < z.end ? C.data_to : z.end;
  const from = a.start.slice(0, 4) !== end.slice(0, 4) ? ` ${a.start.slice(0, 4)}` : '';   // name both years when they differ
  return `${dayMon(a.start)}${from} – ${dayMon(end)} ${end.slice(0, 4)}`;
}

// -------------------------------------------------------------- timeline ---
let playTimer = 0;
function setWeek(w: number | null) {
  if (state.playing) stopPlay();
  state.week = w; state.pinKey = null; hideTip();
  render();
}
function stopPlay() {
  clearInterval(playTimer); state.playing = false;
  const b = $('playBtn');
  b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Play week by week'); b.title = 'Play week by week';
}
function startPlay() {
  // Skip the quiet lead-in: begin at the first week that reaches 2% of the peak.
  const totals = C.perweek.map((p) => p.total), max = Math.max(...totals);
  if (max <= 0) return;
  state.playing = true; state.pinKey = null;
  state.week = totals.findIndex((v) => v >= max * 0.02);
  const b = $('playBtn');
  b.setAttribute('aria-pressed', 'true'); b.setAttribute('aria-label', 'Stop'); b.title = 'Stop';
  render();
  playTimer = window.setInterval(() => {
    if (state.week! >= C.weeks.length - 1) { setWeek(null); return; }   // back to the chosen period
    state.week!++; render();
  }, 1700);
}
function wireTimeline() {
  $('playBtn').addEventListener('click', () => (state.playing ? setWeek(null) : startPlay()));
  const tl = $('trend');
  const weekAt = (e: Event) => { const c = (e.target as HTMLElement).closest<HTMLElement>('.tl-col'); return c ? Number(c.dataset.w) : null; };
  tl.addEventListener('click', (e) => { const w = weekAt(e); if (w != null) setWeek(state.week === w ? null : w); });
  tl.addEventListener('mousemove', (e) => {
    const w = weekAt(e); if (w == null) { hideTip(); return; }
    const r = $('map').getBoundingClientRect(), v = C.perweek[w].total;
    showTip(`<div class="tip-hd"><b>${C.weeks[w].label}</b></div><div class="tip-big"><span class="tv">${fmt(v)}</span> ${C.unit}</div>
      <div class="tip-meta">${people(v)}</div>${w === C.weeks.length - 1 && lastWeekPartial() ? '<div class="tip-hint">This week was not complete when the data was built</div>' : ''}
      <div class="tip-hint">${state.week === w ? 'Click to go back to the full period' : 'Click to show only this week'}</div>`, { x: e.clientX - r.left, y: e.clientY - r.top });
  });
  tl.addEventListener('mouseleave', hideTip);
  tl.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const last = C.weeks.length - 1;
    setWeek(state.week == null ? last : Math.max(firstWeek(C), Math.min(last, state.week + step)));
  });
}

// Hovering a Sankey ribbon highlights the matching arrow on the map (and vice versa).
function wireSankey() {
  $('flows').querySelectorAll<SVGElement>('.sk-link').forEach((r) => {
    const k = (r as any).dataset.key || null;
    r.addEventListener('mouseenter', () => { state.hoverKey = k; refreshHighlights(); });
    r.addEventListener('mouseleave', () => { state.hoverKey = null; refreshHighlights(); });
    r.addEventListener('click', () => { state.pinKey = state.pinKey === k ? null : k; refreshHighlights(); });
  });
}
function syncSankey() {
  const focus = state.pinKey ?? state.hoverKey;
  $('flows').querySelectorAll<SVGElement>('.sk-link').forEach((el) => {
    const k = (el as any).dataset.key as string;
    const touches = state.listArea ? k.split(SEP).includes(state.listArea) : false;
    el.classList.toggle('on', focus != null ? k === focus : touches);
    el.classList.toggle('dim', focus != null ? k !== focus : (state.listArea != null && !touches && areaHasFlows(state.listArea)));
  });
}
// Hovering a bar highlights the area on the map; clicking a governorate drills in.
function wireBars() {
  $('bars').querySelectorAll<HTMLElement>('.br-row').forEach((row) => {
    const pc = row.dataset.pc!;
    row.addEventListener('mouseenter', () => { state.hoverArea = state.listArea = pc; refreshHighlights(); listFocus(pc); });
    row.addEventListener('mouseleave', () => { state.hoverArea = state.listArea = null; refreshHighlights(); listFocus(null); });
    if (row.classList.contains('drill')) {
      row.addEventListener('click', () => drill(pc));
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drill(pc); } });
    }
  });
}
function syncBars() {
  $('bars').querySelectorAll<HTMLElement>('.br-row').forEach((row) => row.classList.toggle('on', row.dataset.pc === state.hoverArea));
}

// ---------------------------------------------------------------- chrome ---
function updateChrome() {
  const flow = C.metric_type === 'flow';
  $('appTitle').textContent = C.label ? `${C.country} · ${C.label}` : `${C.country} · Displacement Monitor`;
  $('appSub').textContent = C.subtitle ?? (flow ? 'New internal displacement — origin → destination'
    : 'Present internally displaced persons (stock) — by round');
  $('trendTitle').textContent = flow ? 'When people moved' : 'Stock over rounds';
  $('barsTitle').textContent = state.level === 'gov' ? 'Arrivals by governorate' : 'Arrivals by district';
  $('flowTitle').textContent = 'Where people went';
  $('flowSub').textContent = state.level === 'gov'
    ? (flow ? 'governorate → governorate' : 'origin → present area')
    : 'district → district';
  const pplNote = !(flow && C.hh_to_people > 1) ? ''
    : reported() ? `People = individuals as published by IOM, which estimates about ${C.hh_to_people} per household.`
    : `People = households × ${C.hh_to_people} (estimated; this dataset records households only).`;
  $('srcNote').innerHTML = `Source: IOM DTM — ${flow ? (C.label ?? 'Rapid Displacement Tracking') : 'DTM API'}. `
    + `Boundaries: geoBoundaries; names and borders do not imply endorsement. ${pplNote}`
    + (flow ? ' Figures count recorded displacements, not people currently displaced, so someone displaced twice may be counted twice.' : '');

  $('viewSeg').querySelectorAll<HTMLElement>('button').forEach((b) => {
    b.setAttribute('aria-pressed', String((b.dataset.v === 'circle') === showCircle()));
    (b as HTMLButtonElement).disabled = b.dataset.v === 'circle' && !hasCircle();
  });
  updateRefreshPill();
  const wb = $('weekBadge');
  wb.hidden = state.week == null;
  if (state.week != null) wb.innerHTML = `<b>${C.weeks[state.week].label}</b><span>${fmt(curGov?.total ?? curDist?.total ?? 0)} ${C.unit}</span>`;
  $('hint').hidden = state.week != null || showCircle();
  buildPeriod(flow);
  buildTopN();

  // breadcrumb + back
  $('backBtn').hidden = state.level !== 'dist';
  const crumb = $('crumb');
  if (state.level === 'dist') {
    crumb.innerHTML = `<button class="crumb-lnk" id="crumbAll">${C.country}</button><span class="crumb-sep">›</span><b>${nameOf(state.selGov!)}</b><span class="crumb-dim">districts</span>`;
    $('crumbAll').addEventListener('click', goUp);
  } else {
    crumb.innerHTML = `<b>${C.country}</b><span class="crumb-dim">all governorates</span>`;
  }
  $('hint').innerHTML = state.level === 'gov'
    ? '<b>Click</b> a governorate for districts · <b>Hover</b> an arrow for details'
    : '<b>Esc</b> or <b>‹</b> to go back · <b>Click</b> a neighbour to switch';
  buildLegend();
}

function updateRefreshPill() {
  const pill = $('refreshPill');
  const built = new Date(DATA.generated + 'T00:00:00');
  const latest = C.data_to ?? C.weeks[C.weeks.length - 1]?.end;   // last record, not the end of its week
  const days = Math.floor((Date.now() - built.getTime()) / 86400000);
  const d = (s?: string) => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const stale = days > 8 ? 'stale' : days > 3 ? 'aging' : 'fresh';
  const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  pill.className = 'refresh ' + stale;
  pill.innerHTML = `<span class="rdot"></span> Updated ${d(DATA.generated)}`;
  pill.title = `Data built ${d(DATA.generated)} (${ago}); latest record ${d(latest)}`;
}

function buildPeriod(flow: boolean) {
  const seg = $('periodSeg'), lab = $('periodLab');
  if (flow) {
    lab.textContent = 'Period';
    const n = C.weeks.length;
    const opts = [{ v: 0, t: 'All' }, { v: 4, t: '4 wks' }, { v: 2, t: '2 wks' }, { v: 1, t: 'Latest' }].filter((o) => o.v <= n);
    seg.innerHTML = opts.map((o) => `<button data-p="${o.v}" aria-pressed="${state.week == null && state.period === o.v}">${o.t}</button>`).join('');
  } else {
    lab.textContent = 'Round';
    const n = C.weeks.length; const cur = state.period < 0 || state.period >= n ? n - 1 : state.period;
    seg.innerHTML = `<select id="roundSel" aria-label="Round">${C.weeks.map((w) => `<option value="${w.i}" ${cur === w.i ? 'selected' : ''}>${w.label}</option>`).join('')}</select>`;
    $('roundSel').addEventListener('change', (e) => { state.period = Number((e.target as HTMLSelectElement).value); render(); });
  }
  seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.period = Number((b as HTMLElement).dataset.p); state.week = null; stopPlay(); state.pinKey = null; render();
  }));
  $('periodRange').textContent = `· ${rangeText()}`;
}

function buildTopN() {
  const seg = $('topNSeg');
  const circ = showCircle(), cur = circ ? state.topC : state.topN;
  const opts = [...(circ ? [25, 50] : [10, 20]).map((v) => ({ v, t: 'Top ' + v })), { v: 0, t: 'All' }];
  seg.innerHTML = opts.map((o) => `<button data-n="${o.v}" aria-pressed="${cur === o.v}">${o.t}</button>`).join('');
  seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state[circ ? 'topC' : 'topN'] = Number((b as HTMLElement).dataset.n); state.pinKey = null; render();
  }));
}

function buildLegend() {
  if (showCircle()) {
    $('legend').innerHTML = `
      <div class="lg-sec"><div class="lg-t">How to read it</div>
        <div class="lg-read"><svg width="150" height="26" aria-hidden="true"><g fill="var(--legend-arrow)"><rect width="7" height="26"/><path d="M8 1C50 2 80 9 121 11.5L117 4l24 9-24 9 4-7.5C80 17 50 24 8 25Z" opacity=".68"/><rect x="143" width="7" height="26" opacity=".35"/></g></svg></div>
        <div class="lg-ends lg-wide"><span>left here</span><span>arrived here</span></div></div>
      <div class="lg-sec lg-txt">Colour shows where they left.<br>Wide start = more ${C.unit}.<br>Pale = same governorate.</div>`;
    return;
  }
  const A = curGov ?? curDist!;
  const ramp = tokens.ramp.map((c) => `<i style="background:rgb(${c.join(',')})"></i>`).join('');
  const k = Math.min(1.25, zoomK()), maxV = scene.maxV;   // same widths as on the map
  const samples = [maxV / 16, maxV].filter((v) => v >= 1).map((v) => Math.round(v));
  const nTotal = curGov ? curGov.flows.length : curDist!.intern.length + curDist!.inflow.length;
  const nShown = scene.arrows.length;
  // Only origins that are on the map right now.
  const seen = new Set([...scene.arrows, ...scene.loops].map((a) => a.key.split(SEP)[0]));
  const main = mainOrigins().filter((pc) => seen.has(pc));
  const chip = (c: RGB, t: string) => `<span class="lg-chip"><i style="background:${rgbCss(c)}"></i>${t}</span>`;
  $('legend').innerHTML = `
    <div class="lg-sec">
      <div class="lg-t">Arrow colour <span>where people left · ↻ stayed in area</span></div>
      <div class="lg-chips">${main.map((pc) => chip(originColor(pc), nameOf(pc))).join('')}${[...seen].some((pc) => !main.includes(pc)) ? chip(tokens.originOther, 'Other') : ''}</div>
    </div>
    <div class="lg-sec">
      <div class="lg-t">Arrow width <span>${C.unit}</span></div>
      <div class="lg-arrows">${samples.map((v) => `<span class="lg-arrow">${legendArrowSVG(arrowWidth(v, maxV, k), undefined, 34)}<b>${fmtK(v)}</b></span>`).join('')}</div>
    </div>
    <div class="lg-sec">
      <div class="lg-t">Area colour <span>arrivals</span></div>
      <div class="lg-ramp">${ramp}</div>
      <div class="lg-ends"><span>few</span><span>${fmtK(destMax(A.dest))}</span></div>
    </div>`;
  $('routesShown').textContent = nShown < nTotal ? `${nShown} of ${nTotal} routes` : `All ${nTotal} routes`;
}

// -------------------------------------------------------------- controls ---
function buildCountrySelector(labels: string[]) {
  const sel = $<HTMLSelectElement>('countrySel');
  sel.innerHTML = labels.map((n) => `<option value="${n}">${n}</option>`).join('')
    + DATA.pending.map((n) => `<option value="${n}" disabled>${n} (coming soon)</option>`).join('');
  sel.value = state.country;
  sel.addEventListener('change', () => {
    selectCountry(sel.value);
    fitCountry(true); render();
  });
}

function wireControls() {
  wireCircle();
  $('viewSeg').addEventListener('click', (e) => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.v as State['view'] | undefined;
    if (!v || v === state.view) return;
    state.view = v; state.hoverKey = state.pinKey = state.hoverArea = state.listArea = null;
    hideTip(); syncLegend(); render();
  });
  wireMapClicks();
  wireTimeline();
  $('backBtn').addEventListener('click', goUp);
  $('zoomIn').addEventListener('click', () => zoomBy(1));
  $('zoomOut').addEventListener('click', () => zoomBy(-1));
  $('zoomFit').addEventListener('click', fitCurrent);
  const anim = $('animBtn');
  const syncAnim = () => anim.setAttribute('aria-pressed', String(state.animate));
  syncAnim();
  anim.addEventListener('click', () => {
    state.animate = !state.animate; syncAnim();
    state.animate ? startAnim() : stopAnim();
  });
  $('themeBtn').addEventListener('click', () => {
    const now = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    setTheme(now);
    try { localStorage.setItem('dm-theme', now); } catch { /* storage unavailable */ }
    render();
  });
  window.addEventListener('keydown', onKey);
  $('map').addEventListener('mouseleave', () => { hideTip(); setHover(null, null); });
  // Pointer over a floating control = not over the map: clear map hover state.
  document.querySelectorAll<HTMLElement>('.mapbox, .maptools, .hint').forEach((el) =>
    el.addEventListener('pointerenter', () => { hideTip(); setHover(null, null); }));
  // Collapse the legend by default on narrower screens so it never covers the map.
  syncLegend(); narrow.addEventListener('change', syncLegend);
}

function initTheme() {
  let t: string | null = null;
  try { t = localStorage.getItem('dm-theme'); } catch { /* ignore */ }
  setTheme(t === 'dark' || t === 'light' ? t : 'light');
}
function setTheme(t: string) {
  document.documentElement.setAttribute('data-theme', t);
  $('app').setAttribute('data-theme', t);
  tokens = readTokens();
}
