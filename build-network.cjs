// 길 그물 만들기 (2026-12-07, 대표님 결정: "전부 길이니 인접한 길은 합친다")
// 입력: map25/data/park.js (현장 기록 reference + OSM path), map25/data/estimated-paths.js (보완 구간)
// 출력: map25/data/walk-network.js — 겹친 선을 한 줄로 합친 길 그물 + 확인이 필요한 끊긴 곳 목록
// 원본 선은 고치지 않는다. 다시 만들 때: node build-network.cjs
const fs = require('fs'), path = require('path');
const D = path.join(__dirname, 'map25', 'data');
global.window = {};
for (const f of ['park.js', 'estimated-paths.js', 'facilities.js']) new Function(fs.readFileSync(path.join(D, f), 'utf8'))();

const OPT = { mergeM: 4, stepM: 1.5, joinM: 4.5, gapMaxM: 20 };
const R = 6371008.8, DEG = Math.PI / 180, HOME = window.ECO_FACILITIES.center, COS = Math.cos(HOME[1] * DEG);
const xy = p => [(p[0] - HOME[0]) * DEG * R * COS, (p[1] - HOME[1]) * DEG * R];
const ll = p => [+(HOME[0] + p[0] / (DEG * R * COS)).toFixed(8), +(HOME[1] + p[1] / (DEG * R)).toFixed(8)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function nearestOnSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  const q = [a[0] + t * dx, a[1] + t * dy]; return { q, d: dist(p, q) };
}
function nearestOnLines(p, lines, skip) {
  let best = { d: Infinity };
  lines.forEach((l, li) => { if (li === skip) return; for (let i = 1; i < l.pts.length; i++) { const r = nearestOnSeg(p, l.pts[i - 1], l.pts[i]); if (r.d < best.d) best = { ...r, li }; } });
  return best;
}
function sample(cs) {
  const out = [cs[0]];
  for (let i = 1; i < cs.length; i++) { const n = Math.max(1, Math.ceil(dist(cs[i - 1], cs[i]) / OPT.stepM)); for (let k = 1; k <= n; k++) out.push([cs[i - 1][0] + (cs[i][0] - cs[i - 1][0]) * k / n, cs[i - 1][1] + (cs[i][1] - cs[i - 1][1]) * k / n]); }
  return out;
}

// 1) 원본 선 — 현장 기록을 먼저 놓고, 그다음 OSM, 마지막에 보완 구간. 먼저 놓인 선이 그 자리를 차지한다.
const src = [
  ...window.ECO_PARK.features.filter(f => f.properties.kind === 'reference').map(f => ({ f, kind: 'recorded' })),
  ...window.ECO_PARK.features.filter(f => f.properties.kind === 'path').map(f => ({ f, kind: 'osm' })),
  ...window.ECO_ESTIMATED.features.map(f => ({ f, kind: 'filled' }))
].map(({ f, kind }) => ({ kind, name: f.properties.name || f.properties.id, stairs: /계단/.test(f.properties.name || '') || f.properties.highway === 'steps', pts: f.geometry.coordinates.map(xy) }));

// 2) 합치기 — 이미 놓인 길에서 mergeM 안에 있는 부분은 버리고, 벗어난 부분만 새 줄로 놓는다.
//    새 줄의 양 끝은 기존 길 위의 가장 가까운 점까지 이어서 갈림길을 만든다.
const net = [];
let srcTotal = 0;
for (const s of src) {
  const sp = sample(s.pts);
  for (let i = 1; i < sp.length; i++) srcTotal += dist(sp[i - 1], sp[i]);
  const covered = sp.map(p => net.length ? nearestOnLines(p, net).d <= OPT.mergeM : false);
  let run = null;
  const flush = endIdx => {
    if (!run) return;
    let pts = run.pts;
    const snap = p => { const r = nearestOnLines(p, net); return r.d <= OPT.mergeM + 1 ? r.q : null; };
    if (run.start > 0) { const q = snap(sp[run.start - 1]); if (q) pts = [q, ...pts]; }
    if (endIdx < sp.length) { const q = snap(sp[endIdx]); if (q) pts = [...pts, q]; }
    let len = 0; for (let k = 1; k < pts.length; k++) len += dist(pts[k - 1], pts[k]);
    if (pts.length > 1 && len >= 2) net.push({ kind: s.kind, stairs: s.stairs, from: s.name, pts });
    run = null;
  };
  sp.forEach((p, i) => {
    if (!covered[i]) { if (!run) run = { start: i, pts: [] }; run.pts.push(p); }
    else flush(i);
  });
  flush(sp.length);
}

// 3) 점 줄이기 (모양은 유지)
const thin = pts => {
  const keep = [pts[0]];
  for (let k = 1; k < pts.length - 1; k++) {
    const a = keep.at(-1), b = pts[k], c = pts[k + 1];
    const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (dist(a, c) || 1);
    if (cross > 0.3 || dist(a, b) > 20) keep.push(b);
  }
  keep.push(pts.at(-1)); return keep;
};
for (const l of net) l.pts = thin(l.pts);

// 4) 끊긴 곳 — 다른 길에 joinM 안으로 닿지 않는 끝점 가운데 gapMaxM 안에 다른 길이 있는 곳
const gaps = [];
net.forEach((l, li) => {
  for (const p of [l.pts[0], l.pts.at(-1)]) {
    const r = nearestOnLines(p, net, li);
    if (r.d > OPT.joinM && r.d <= OPT.gapMaxM) gaps.push({ at: p, to: r.q, d: r.d, line: li });
  }
});
gaps.sort((a, b) => a.d - b.d);
// 두 끝이 서로를 가리키는 같은 끊김은 하나만 남긴다
for (let i = gaps.length - 1; i >= 0; i--) if (gaps.slice(0, i).some(g => dist(g.at, gaps[i].to) < 3 || dist(g.to, gaps[i].at) < 3 || dist(g.at, gaps[i].at) < 3)) gaps.splice(i, 1);

let netTotal = 0; for (const l of net) for (let k = 1; k < l.pts.length; k++) netTotal += dist(l.pts[k - 1], l.pts[k]);
const out = {
  generated: new Date().toISOString().slice(0, 10),
  note: '겹친 선을 한 줄로 합친 길 그물. 원본: park.js(현장 기록·OSM), estimated-paths.js(보완 구간). node build-network.cjs 로 다시 만든다.',
  options: OPT,
  stats: { sourceM: Math.round(srcTotal), networkM: Math.round(netTotal), lines: net.length },
  lines: net.map((l, i) => ({ id: 'n' + (i + 1), kind: l.kind, stairs: l.stairs || undefined, from: l.from, coordinates: l.pts.map(ll) })),
  // 끊긴 곳: approved 가 true 인 것만 길찾기에서 잇는다. 대표님 확인 뒤 true 로 바꾼다.
  gaps: gaps.map((g, i) => ({ id: 'G' + (i + 1), meters: +g.d.toFixed(1), from: ll(g.at), to: ll(g.to), line: 'n' + (g.line + 1), approved: false }))
};
// 이전에 승인한 끊긴 곳은 위치가 같으면 그대로 둔다
const outPath = path.join(D, 'walk-network.js');
if (fs.existsSync(outPath)) {
  try { const old = new Function('window', fs.readFileSync(outPath, 'utf8') + ';return window.ECO_NETWORK;')({}); for (const g of out.gaps) { const o = old.gaps?.find(x => x.approved && dist(xy(x.from), xy(g.from)) < 1); if (o) g.approved = true; } } catch { }
}
fs.writeFileSync(outPath, '// 자동 생성 — build-network.cjs\nwindow.ECO_NETWORK = ' + JSON.stringify(out) + ';\n');
console.log(out.stats, 'gaps', out.gaps.map(g => g.id + ' ' + g.meters + 'm'));
