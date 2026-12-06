// 360° 거리뷰 — 지도에서 거리뷰 모드를 켜면 360 사진이 있는 곳에 카메라 표시가 뜨고,
// 누르면 위쪽(휴대폰) 또는 오른쪽(PC)에 360 사진을 띄운다. 지도는 함께 보이며 보고 있는 곳을 표시한다.
// 사진은 에코월드 360 투어 서버에서 그대로 연다(data/streetview.js). 비용·키 없음.
export function createStreetView({ map, maplibregl, facilities, select, toast, isDesktop, setSheet }) {
  const DATA = window.ECO_STREETVIEW;
  const $ = id => document.getElementById(id);
  if (!DATA?.scenes?.length) return null;

  const byName = new Map(facilities.map(f => [f.name, f]));
  const groups = new Map(); // 시설 이름 → 장면 목록
  for (const s of DATA.scenes) {
    if (!byName.has(s.place)) continue;
    if (!groups.has(s.place)) groups.set(s.place, []);
    groups.get(s.place).push(s);
  }
  const st = { mode: false, pins: [], here: null, place: null, scene: null };

  const guiding = () => document.getElementById('app').classList.contains('guiding');
  const thumbOf = s => `${DATA.thumbBase}panos/${s.id.replace('scene_', '')}.tiles/thumb.jpg`;
  const scenesFor = f => (f && groups.get(f.name)) || [];
  const sceneUrl = s => `${DATA.base}?startscene=${encodeURIComponent(s.id)}`;
  const posOf = (s, f) => (s.lng != null ? [s.lng, s.lat] : [f.lng, f.lat]);

  // ------------------------------------------------ 지도 위 카메라 표시
  function drawPins() {
    clearPins();
    for (const [name, list] of groups) {
      const f = byName.get(name);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sv-pin';
      b.setAttribute('aria-label', `${name} 거리뷰 ${list.length}장면 보기`);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5c5 0 9 3.1 9 7s-4 7-9 7-9-3.1-9-7 4-7 9-7Zm0 2c-3.9 0-7 2.2-7 5s3.1 5 7 5 7-2.2 7-5-3.1-5-7-5Zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z"/></svg><b>${list.length}</b>`;
      b.addEventListener('click', e => { e.stopPropagation(); open(f); });
      st.pins.push(new maplibregl.Marker({ element: b }).setLngLat([f.lng, f.lat]).addTo(map));
    }
  }
  function clearPins() { st.pins.forEach(m => m.remove()); st.pins = []; }

  function setMode(on) {
    st.mode = on;
    $('svToggle').setAttribute('aria-pressed', String(on));
    $('svToggle').setAttribute('aria-label', on ? '거리뷰 표시 끄기' : '거리뷰 보기');
    document.getElementById('app').classList.toggle('sv-mode', on);
    if (on) { drawPins(); toast(`360° 거리뷰가 있는 곳 ${groups.size}곳 — 파란 표시를 눌러 보세요.`); }
    else clearPins();
  }

  // ------------------------------------------------ 보고 있는 곳 표시(방향 부채꼴 없이 점만: 투어에 방향 정보가 없음)
  function markHere(pos) {
    if (!st.here) {
      const d = document.createElement('div'); d.className = 'sv-here'; d.setAttribute('aria-hidden', 'true');
      st.here = new maplibregl.Marker({ element: d }).setLngLat(pos).addTo(map);
    } else st.here.setLngLat(pos);
  }

  // ------------------------------------------------ 보기 창
  function show(scene) {
    const f = byName.get(scene.place);
    st.scene = scene;
    $('svTitle').textContent = scene.title;
    $('svPlace').textContent = scene.place + (scene.guess ? ' 부근(추정)' : '');
    const frame = $('svFrame');
    $('svViewer').classList.add('loading');
    // 투어 서버가 느려 페이지가 열린 뒤에도 사진이 뜨기까지 몇 초 더 걸린다 — 안내 문구를 조금 더 둔다.
    clearTimeout(st.loadTimer);
    frame.onload = () => { st.loadTimer = setTimeout(() => $('svViewer').classList.remove('loading'), 4000); };
    frame.src = sceneUrl(scene);
    $('svFull').href = sceneUrl(scene);
    for (const c of $('svScenes').children) c.setAttribute('aria-current', String(c.dataset.id === scene.id));
    const pos = posOf(scene, f);
    markHere(pos);
    const vh = window.innerHeight;
    if (guiding()) return;            // 길안내 중에는 안내 카메라를 그대로 둔다
    map.easeTo({ center: pos, zoom: Math.max(map.getZoom(), 17), duration: 450,
      padding: isDesktop()
        ? { top: 40, bottom: 40, left: Math.round((document.getElementById('sheet')?.getBoundingClientRect().right || 0) + 24), right: Math.round(window.innerWidth * 0.55 + 24) }
        : { top: Math.round(vh * 0.58 + 16), bottom: 24, left: 24, right: 24 } });
  }

  function open(f, sceneId) {
    const list = scenesFor(f);
    if (!list.length) { toast('이 시설은 아직 360° 사진이 없어요.'); return; }
    st.place = f.name;
    if ($('svViewer').hidden) st.opener = document.activeElement; // 닫을 때 돌아갈 곳
    const strip = $('svScenes'); strip.textContent = '';
    for (const s of list) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sv-chip'; b.dataset.id = s.id;
      const img = document.createElement('img');
      img.src = thumbOf(s); img.alt = ''; img.loading = 'lazy';
      const t = document.createElement('span'); t.textContent = s.title;
      b.append(img, t);
      b.addEventListener('click', () => show(s));
      strip.append(b);
    }
    $('svViewer').hidden = false;
    document.getElementById('app').classList.add('sv-open');
    if (!isDesktop()) setSheet('collapsed');
    show(list.find(s => s.id === sceneId) || list[0]);
    $('svClose').focus({ preventScroll: true });
  }

  function close() {
    if ($('svViewer').hidden) return;
    $('svViewer').hidden = true;
    $('svFrame').src = 'about:blank';
    document.getElementById('app').classList.remove('sv-open');
    st.here?.remove(); st.here = null;
    if (!guiding()) map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 300 });
    const back = st.opener; st.opener = null;
    if (back && back.isConnected && back.offsetParent) back.focus({ preventScroll: true });
    else if (!$('svToggle').closest('[hidden]')) $('svToggle').focus({ preventScroll: true });
  }

  // ------------------------------------------------ 길안내 중 왼쪽 아래 작은 거리뷰
  // 지금 위치(또는 40m 앞)에서 가장 가까운 360 장면을 작게 띄운다. 항공뷰는 길 위 사진이 없을 때만 쓴다.
  const MINI_MAX = 150; // m — 이보다 멀면 띄우지 않는다
  const meters = (a, b) => {
    const k = Math.PI / 180, x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * k), y = b[1] - a[1];
    return Math.hypot(x, y) * k * 6371000;
  };
  const allScenes = [...groups.values()].flat().map(s => ({ s, pos: posOf(s, byName.get(s.place)) }));
  function nearestScene(pos, ahead) {
    let best = null;
    for (const c of allScenes) {
      const d = Math.min(meters(pos, c.pos), ahead ? meters(ahead, c.pos) + 10 : Infinity);
      const score = d + (c.s.aerial ? 60 : 0);   // 길 위 사진을 먼저
      if (d <= MINI_MAX && (!best || score < best.score)) best = { ...c, d: meters(pos, c.pos), score };
    }
    return best;
  }
  function updateMini(e) {
    const mini = $('svMini');
    const g = e.detail;
    if (!g?.on) { mini.hidden = true; st.mini = null; return; }
    const hit = nearestScene(g.pos, g.ahead);
    if (!hit) { mini.hidden = true; st.mini = null; return; }
    const dist = hit.d < 15 ? '이 근처' : `약 ${Math.round(hit.d / 10) * 10}m`;
    if (st.mini?.s.id !== hit.s.id) {
      $('svMiniImg').src = thumbOf(hit.s);
      $('svMiniName').textContent = hit.s.title;
    }
    $('svMiniDist').textContent = dist;
    mini.setAttribute('aria-label', `거리뷰 크게 보기: ${hit.s.title}, ${dist}`);
    st.mini = hit;
    mini.hidden = false;
  }
  addEventListener('eco-guide', updateMini);
  $('svMini').addEventListener('click', () => { if (st.mini) open(byName.get(st.mini.s.place), st.mini.s.id); });

  $('svToggle').addEventListener('click', () => setMode(!st.mode));
  $('svClose').addEventListener('click', close);
  $('svInfo').addEventListener('click', () => { const f = byName.get(st.place); st.opener = null; close(); if (f) select(f.id); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('svViewer').hidden) { e.stopPropagation(); close(); } }, true);

  return { scenesFor, open, close, setMode, isOpen: () => !$('svViewer').hidden, count: groups.size };
}
