/* 일본 여행 동선지도
 * - 일자별 장소/체류시간/희망 도착시간 입력
 * - Google Routes API로 자동차 경로·이동시간 계산
 * - Google Maps 지도에 일자별 색상으로 동선 표시
 */
(() => {
  "use strict";

  const STORE = "jtm.trip.v1";
  const KEY_STORE = "jtm.apiKey";
  const COLORS = ["#E4572E", "#2E86AB", "#3BB273", "#8E44AD", "#E09F3E", "#D1495B", "#1B998B", "#5C6BC0", "#6D597A", "#00798C"];
  const ALL = -1;
  // 모두에게 저장: 이 저장소의 trip.json을 GitHub API로 커밋
  const GH = { owner: "ellapt89", repo: "okinawa_trip", branch: "main", path: "trip.json" };
  const GH_API = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.path}`;

  const $ = (s) => document.querySelector(s);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const safeSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 저장 불가 환경 */ } };

  /* ---------- 시간 유틸 ---------- */
  const toMin = (hhmm) => { if (!hhmm) return null; const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  const fmtClock = (min) => {
    const d = Math.floor(min / 1440), r = ((min % 1440) + 1440) % 1440;
    const s = `${String(Math.floor(r / 60)).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}`;
    return d > 0 ? `${s}(+${d})` : s;
  };
  const fmtDur = (min) => {
    min = Math.round(min);
    if (min < 60) return `${min}분`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h}시간 ${m}분` : `${h}시간`;
  };
  const fmtKm = (m) => (m >= 10000 ? `${Math.round(m / 1000)}km` : `${(m / 1000).toFixed(1)}km`);
  const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
  const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso + "T00:00"); return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`; };
  const addDays = (iso, n) => { const d = new Date((iso || today()) + "T00:00"); d.setDate(d.getDate() + n); return isoOf(d); };
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => isoOf(new Date());

  /* ---------- 상태 ---------- */
  // 이동 수단: 자동차·도보는 Routes API로 계산, 대중교통은 직접 입력한 시간 사용
  const MODES = {
    DRIVE: { icon: "🚗", label: "자동차", word: "운전" },
    TRANSIT: { icon: "🚌", label: "대중교통", word: "대중교통" },
    WALK: { icon: "🚶", label: "도보", word: "걷기" },
  };
  const MODE_KEYS = ["DRIVE", "TRANSIT", "WALK"];
  const SAMPLE_TITLE = "간사이 3일 자동차 여행";
  const newDay = (date) => ({ id: uid(), date, start: "09:00", mode: "DRIVE", places: [], legs: [] });
  const modeOf = (day) => (MODES[day.mode] ? day.mode : "DRIVE");
  const legMode = (day, leg) => (leg && MODES[leg.mode] ? leg.mode : modeOf(day));
  const hasManual = (leg) => leg && leg.manualMin != null && leg.manualMin !== "" && Number.isFinite(Number(leg.manualMin));
  // 구간 이동 시간(분): 직접 입력 > 대중교통(미입력은 0) > 계산된 경로
  const legMin = (day, leg) => {
    if (!leg) return 0;
    if (hasManual(leg)) return Math.max(0, Number(leg.manualMin));
    if (legMode(day, leg) === "TRANSIT") return 0;
    return Math.round((leg.sec || 0) / 60);
  };
  const newTrip = () => ({ title: "일본 여행", days: [newDay(today())] });
  const ll5 = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const legKey = (day, i) => `${legMode(day, day.legs[i])}:${ll5(day.places[i])}|${ll5(day.places[i + 1])}`;

  // 예전 형식(일자 단위 routeKey)도 그대로 읽히도록 정리
  function migrate(t) {
    t.days.forEach((d) => {
      d.id ||= uid();
      d.places ||= [];
      d.legs ||= [];
      if (!MODES[d.mode]) d.mode = "DRIVE";
      d.places.forEach((p) => (p.id ||= uid()));
      const n = Math.max(0, d.places.length - 1);
      if (d.legs.length === n) {
        const oldKey = d.mode + ":" + d.places.map(ll5).join("|");
        const cached = d.routeKey && d.routeKey === oldKey;
        d.legs.forEach((leg, i) => {
          leg.a ||= d.places[i].id;
          leg.b ||= d.places[i + 1].id;
          if (cached && !leg.key) leg.key = legKey(d, i);
        });
      } else if (!d.legs.every((l) => l.a && l.b)) d.legs = [];
      delete d.routeKey;
      syncLegs(d);
    });
    return t;
  }

  // 장소 순서가 바뀌어도 같은 두 장소 사이 구간의 이동 수단·입력 시간·경로를 유지
  function syncLegs(day) {
    const old = new Map(day.legs.filter((l) => l && l.a && l.b).map((l) => [l.a + ">" + l.b, l]));
    const legs = [];
    for (let i = 0; i < day.places.length - 1; i++) {
      const a = day.places[i].id, b = day.places[i + 1].id;
      legs.push(old.get(a + ">" + b) || { a, b, mode: modeOf(day), sec: 0, m: 0, poly: null });
    }
    day.legs = legs;
  }

  const META = "jtm.trip.meta";
  const TOKEN_STORE = "jtm.ghToken";
  const hadMeta = !!safeGet(META);
  let meta = loadMeta();
  let editCount = 0;
  const saved = load();
  let trip = saved || newTrip();
  let active = 0;
  let focusId = null;
  let apiKey = "";
  let gmReady = false;
  let map, infoWin, AdvancedMarker, PlaceCls, placesLib;
  let overlays = [];
  const routing = new Set(); // 경로 계산 중인 day id

  function load() {
    try {
      const t = JSON.parse(safeGet(STORE));
      if (t && Array.isArray(t.days) && t.days.length) return migrate(t);
    } catch { /* 무시 */ }
    return null;
  }
  function loadMeta() {
    try {
      const m = JSON.parse(safeGet(META));
      if (m && typeof m === "object") return { baseUpdatedAt: m.baseUpdatedAt || "", dirty: !!m.dirty, skip: m.skip || "" };
    } catch { /* 무시 */ }
    return { baseUpdatedAt: "", dirty: false, skip: "" };
  }
  const saveMeta = () => safeSet(META, JSON.stringify(meta));
  // edit=true: 사용자가 고친 것(이 기기에만 저장됨 표시). 경로 캐시 갱신은 edit 아님
  function save(edit = false) {
    if (edit) { meta.dirty = true; editCount++; }
    safeSet(STORE, JSON.stringify(trip));
    saveMeta();
  }
  // 최신 공유 일정: GitHub API(바로 반영) → 안 되면 Pages의 trip.json(최대 10분 캐시)
  async function fetchLatest() {
    const get = async (url, opts = {}) => {
      try {
        const r = await fetch(url, { cache: "no-store", ...opts, signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
        if (!r.ok) return null;
        const t = await r.json();
        return t && Array.isArray(t.days) && t.days.length ? t : null;
      } catch { return null; }
    };
    const headers = { Accept: "application/vnd.github.raw+json" };
    return (await get(`${GH_API}?ref=${GH.branch}`, { headers })) || (await get("trip.json", { cache: "no-cache" }));
  }
  const colorOf = (i) => COLORS[i % COLORS.length];
  const curDay = () => (active === ALL ? null : trip.days[active]);

  /* ---------- 일정 계산 ---------- */
  function schedule(day) {
    let t = toMin(day.start) ?? 540;
    return day.places.map((p, i) => {
      if (i > 0) t += legMin(day, day.legs[i - 1]);
      const reach = t;
      let arrive = t, wait = 0, late = 0;
      const fixed = toMin(p.fixed);
      if (fixed != null) {
        if (fixed > t) { wait = fixed - t; arrive = fixed; } else if (t > fixed) late = t - fixed;
      }
      const depart = arrive + (Number(p.stay) || 0);
      t = depart;
      return { reach, arrive, depart, wait, late };
    });
  }
  function daySummary(day) {
    const sch = schedule(day);
    const byMode = { DRIVE: 0, TRANSIT: 0, WALK: 0 };
    const count = { DRIVE: 0, TRANSIT: 0, WALK: 0 };
    let dist = 0, missing = 0;
    day.legs.forEach((l) => {
      const md = legMode(day, l);
      byMode[md] += legMin(day, l);
      count[md]++;
      if (md === "DRIVE") dist += l.m || 0;
      if (md === "TRANSIT" && !hasManual(l)) missing++;
    });
    const end = sch.length ? sch[sch.length - 1].depart : null;
    const lates = sch.filter((s) => s.late > 0).length;
    return { byMode, count, dist, missing, end, lates, sch };
  }
  // "운전 2시간 · 32km · 대중교통 40분 · 걷기 20분"
  function moveText(s, bold = false) {
    const b = (x) => (bold ? `<b>${x}</b>` : x);
    const parts = [];
    if (s.count.DRIVE) parts.push(`운전 ${b(fmtDur(s.byMode.DRIVE))}${s.dist ? ` · ${b(fmtKm(s.dist))}` : ""}`);
    if (s.count.TRANSIT) parts.push(`대중교통 ${b(fmtDur(s.byMode.TRANSIT))}${s.missing ? ` <span style="color:var(--warn)">(시간 미입력 ${s.missing}구간)</span>` : ""}`);
    if (s.count.WALK) parts.push(`걷기 ${b(fmtDur(s.byMode.WALK))}`);
    return parts.join(" · ");
  }

  /* ---------- 경로 계산 (Google Routes API) ---------- */
  // 자동차·도보 구간 중 캐시가 없는 것만, 같은 수단이 이어지는 구간끼리 묶어서 요청
  const staleLegs = (day) => day.legs.map((l, i) => i).filter((i) => legMode(day, day.legs[i]) !== "TRANSIT" && day.legs[i].key !== legKey(day, i));

  async function ensureRoute(day) {
    if (!gmReady) return;
    syncLegs(day);
    if (routing.has(day.id) || !staleLegs(day).length) return;
    routing.add(day.id);
    render();
    let ok = true;
    try {
      for (let round = 0; round < 3; round++) {
        const idx = staleLegs(day);
        if (!idx.length) break;
        // 연속 + 같은 수단 묶음
        const runs = [];
        idx.forEach((i) => {
          const md = legMode(day, day.legs[i]);
          const last = runs[runs.length - 1];
          if (last && last.mode === md && last.end === i) last.end = i + 1;
          else runs.push({ mode: md, start: i, end: i + 1 });
        });
        for (const r of runs) {
          const pts = day.places.slice(r.start, r.end + 1);
          const legs = day.legs.slice(r.start, r.end);
          const keys = legs.map((_, k) => legKey(day, r.start + k));
          const res = await computeLegs(pts, r.mode);
          legs.forEach((leg, k) => {
            Object.assign(leg, { sec: res[k].sec, m: res[k].m, poly: res[k].poly, key: keys[k] });
            if (res[k].fail) leg.fail = true; else delete leg.fail;
          });
        }
        save();
      }
    } catch (e) {
      ok = false;
      console.error(e);
      toast(`경로 계산 실패: ${e.message}`);
      staleLegs(day).forEach((i) => Object.assign(day.legs[i], { sec: 0, m: 0, poly: null, fail: true }));
    } finally {
      routing.delete(day.id);
      render();
      // 경로가 새로 나오면 그날(또는 전체) 동선이 한눈에 보이게 맞춤
      draw(active === ALL || trip.days[active] === day);
    }
    return ok;
  }

  async function computeLegs(places, mode) {
    // 한 번 요청에 경유지 최대 25개 → 26곳씩 끊어서 요청
    const legs = [];
    for (let s = 0; s < places.length - 1; s += 26) {
      const chunk = places.slice(s, Math.min(s + 27, places.length));
      try {
        legs.push(...(await requestRoute(chunk, mode)));
      } catch (e) {
        if (e.code !== "NO_ROUTE") throw e;
        // 바다 건너기 등으로 전체 경로가 안 나오면 구간별로 다시 시도
        for (let i = 0; i < chunk.length - 1; i++) {
          try { legs.push(...(await requestRoute([chunk[i], chunk[i + 1]], mode))); }
          catch (e2) { if (e2.code !== "NO_ROUTE") throw e2; legs.push({ sec: 0, m: 0, poly: null, fail: true }); }
        }
      }
    }
    return legs;
  }

  async function requestRoute(pts, mode = "DRIVE") {
    const wp = (p) => (p.placeId ? { placeId: p.placeId } : { location: { latLng: { latitude: p.lat, longitude: p.lng } } });
    const body = {
      origin: wp(pts[0]),
      destination: wp(pts[pts.length - 1]),
      intermediates: pts.slice(1, -1).map(wp),
      travelMode: mode,
      languageCode: "ko",
      regionCode: "jp",
      units: "METRIC",
    };
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.legs.duration,routes.legs.distanceMeters,routes.legs.polyline.encodedPolyline",
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      const err = new Error(/Routes API has not been used|is disabled|PERMISSION_DENIED/i.test(msg) ? "Routes API가 켜져 있지 않거나 키 권한이 없어요 (README 참고)" : msg);
      throw err;
    }
    const legs = data?.routes?.[0]?.legs;
    if (!legs || !legs.length) { const e = new Error("경로 없음"); e.code = "NO_ROUTE"; throw e; }
    return legs.map((l) => ({ sec: parseInt(l.duration, 10) || 0, m: l.distanceMeters || 0, poly: l.polyline?.encodedPolyline || null }));
  }

  /* ---------- 패널 렌더 ---------- */
  function render() {
    $("#tripTitle").value = trip.title;
    renderSync();
    renderTabs();
    const day = curDay();
    $("#addBox").style.display = day ? "" : "none";
    if (!day) { renderOverview(); return; }
    renderDayHead(day);
    renderPlaces(day);
    renderSummary(day);
  }

  // 저장 상태: 토큰이 있으면 '모두에게 저장' 버튼, 공유본과 다르면 '이 기기에만 저장됨'
  function renderSync() {
    const btn = $("#saveAllBtn");
    btn.hidden = !getToken();
    btn.classList.toggle("primary", meta.dirty);
  }
  const syncNote = () => (meta.dirty ? `<span class="sync-note" title="'모두에게 저장' 전까지는 이 기기에서만 보여요">이 기기에만 저장됨</span>` : "");

  function renderTabs() {
    const tabs = [`<button class="tab ${active === ALL ? "active" : ""}" data-tab="${ALL}">전체</button>`];
    trip.days.forEach((d, i) => {
      tabs.push(`<button class="tab ${active === i ? "active" : ""}" data-tab="${i}"><span class="dot" style="background:${colorOf(i)}"></span>Day ${i + 1} <small>${esc(fmtDate(d.date))}</small></button>`);
    });
    tabs.push(`<button class="tab add" data-tab="add">+ 일자 추가</button>`);
    $("#tabs").innerHTML = tabs.join("");
    $("#tabs .tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function renderDayHead(day) {
    const i = active;
    $("#dayHead").innerHTML = `
      <div class="day-row">
        <div class="day-name"><span class="dot" style="background:${colorOf(i)}"></span>Day ${i + 1}</div>
        <span class="spacer"></span>
        ${day.places.length >= 2 ? `<a class="btn" href="${gmapsLink(day)}" target="_blank" rel="noopener">구글맵 길안내 ↗</a>` : ""}
        ${trip.days.length > 1 ? `<button class="btn ghost-danger" data-act="del-day">일자 삭제</button>` : ""}
      </div>
      <div class="day-row">
        <label class="field">날짜 <input type="date" data-day="date" value="${esc(day.date)}"></label>
        <label class="field">출발 시간 <input type="time" data-day="start" value="${esc(day.start)}"></label>
        <label class="field">기본 이동 <select data-day="mode">
          ${MODE_KEYS.map((k) => `<option value="${k}" ${modeOf(day) === k ? "selected" : ""}>${MODES[k].icon} ${MODES[k].label}</option>`).join("")}
        </select></label>
      </div>
      ${day.note ? `<p class="day-note">${esc(day.note)}</p>` : ""}`;
  }

  function renderPlaces(day) {
    const list = $("#places");
    if (!day.places.length) {
      list.innerHTML = `<li class="empty">아직 장소가 없어요.<br>위 검색창에서 가고 싶은 곳을 찾거나<br>지도에서 장소를 눌러 추가해 보세요.</li>`;
      return;
    }
    const sch = schedule(day);
    const color = colorOf(active);
    const busy = routing.has(day.id);
    const html = [];
    day.places.forEach((p, i) => {
      if (i > 0) html.push(legRow(day, i - 1, color, busy));
      const s = sch[i];
      const badges = [];
      if (s.late > 0) badges.push(`<span class="badge warn">희망보다 ${fmtDur(s.late)} 늦음</span>`);
      if (s.wait > 0) badges.push(`<span class="badge wait">${fmtDur(s.wait)} 여유</span>`);
      html.push(`
        <li class="place ${focusId === p.id ? "focus" : ""}" data-id="${p.id}">
          <div class="num" style="background:${color}" title="끌어서 순서 바꾸기" draggable="true">${i + 1}</div>
          <div class="p-main">
            <div class="p-name" title="눌러서 자세히 보기·수정">${esc(p.name)}</div>
            ${p.address ? `<div class="p-addr">${esc(p.address)}</div>` : ""}
            ${p.ja?.addr ? `<button class="p-ja" data-act="ja-big" lang="ja" title="큰 글자로 보기">🇯🇵 ${esc(p.ja.addr)}</button>` : ""}
            ${p.memo ? `<div class="p-memo">${esc(p.memo)}</div>` : ""}
            <div class="p-time"><span class="range">${fmtClock(s.arrive)} – ${fmtClock(s.depart)}</span>${badges.join("")}</div>
            <div class="p-inputs">
              <label class="field">머무는 시간 <input type="number" min="0" step="10" inputmode="numeric" data-p="stay" value="${Number(p.stay) || 0}"><span class="unit">분</span></label>
              <label class="field">희망 도착 <input type="time" data-p="fixed" value="${esc(p.fixed || "")}"></label>
            </div>
          </div>
          <div class="p-actions">
            <button class="mini" data-act="up" aria-label="위로" ${i === 0 ? "disabled" : ""}>▲</button>
            <button class="mini" data-act="down" aria-label="아래로" ${i === day.places.length - 1 ? "disabled" : ""}>▼</button>
            <button class="mini" data-act="del" aria-label="삭제">✕</button>
          </div>
        </li>`);
    });
    list.innerHTML = html.join("");
  }

  function legRow(day, li, color, busy) {
    const leg = day.legs[li];
    const md = legMode(day, leg);
    const a = day.places[li], b = day.places[li + 1];
    const modes = MODE_KEYS.map((k) => `<button class="${k === md ? "on" : ""}" data-legmode="${k}" title="${MODES[k].label}" aria-label="${MODES[k].label}" aria-pressed="${k === md}">${MODES[k].icon}</button>`).join("");
    const minInput = (val, ph = "") => `<label class="leg-min"><input type="number" min="0" step="5" inputmode="numeric" data-legmin value="${val}" placeholder="${ph}" aria-label="이동 시간(분)">분</label>`;
    let info;
    if (md === "TRANSIT") {
      const u = new URL("https://www.google.com/maps/dir/");
      u.searchParams.set("api", "1");
      u.searchParams.set("origin", `${a.lat},${a.lng}`);
      u.searchParams.set("destination", `${b.lat},${b.lng}`);
      u.searchParams.set("travelmode", "transit");
      info = `${minInput(hasManual(leg) ? Number(leg.manualMin) : "", "")}
        ${hasManual(leg) ? "" : `<span class="leg-warn">시간을 입력하세요</span>`}
        <a class="leg-link" href="${u}" target="_blank" rel="noopener">구글맵 대중교통 경로 ↗</a>`;
    } else {
      const stale = leg.key !== legKey(day, li);
      let auto;
      if (stale) auto = busy || gmReady ? "경로 계산 중…" : "지도 연결 후 계산돼요";
      else if (leg.fail) auto = "⚠ 경로를 찾지 못했어요 (페리·항공 구간일 수 있어요)";
      else auto = `${fmtDur(leg.sec / 60)} · ${fmtKm(leg.m)}`;
      if (hasManual(leg)) {
        info = `${minInput(Number(leg.manualMin))}<span class="leg-sub">자동: ${stale || leg.fail ? "-" : fmtDur(leg.sec / 60)}</span>
          <button class="leg-clear" data-act="leg-auto" title="자동 계산으로 되돌리기" aria-label="자동 계산으로 되돌리기">✕</button>`;
      } else {
        info = `<span class="leg-txt">${auto}</span><button class="leg-edit" data-act="leg-manual">시간 수정</button>`;
      }
    }
    return `<li class="leg ${leg.fail && md !== "TRANSIT" && !hasManual(leg) ? "fail" : ""} ${md === "TRANSIT" ? "transit" : ""}" data-leg="${li}" style="--leg-color:${color}">
      <div class="leg-modes" role="group" aria-label="이동 수단">${modes}</div>
      <div class="leg-info">${info}</div>
    </li>`;
  }

  function renderSummary(day) {
    const el = $("#daySummary");
    if (!day.places.length) { el.innerHTML = syncNote(); return; }
    const s = daySummary(day);
    el.innerHTML = `
      <span>장소 <b>${day.places.length}곳</b></span>
      ${day.legs.length ? `<span>${moveText(s, true)}</span>` : ""}
      <span>일정 종료 <b>${fmtClock(s.end)}</b></span>
      ${s.lates ? `<span style="color:var(--warn)">⚠ 늦는 곳 ${s.lates}곳</span>` : ""}
      ${syncNote()}`;
  }

  function renderOverview() {
    $("#dayHead").innerHTML = "";
    $("#daySummary").innerHTML = syncNote();
    const tot = { byMode: { DRIVE: 0, TRANSIT: 0, WALK: 0 }, count: { DRIVE: 0, TRANSIT: 0, WALK: 0 }, dist: 0, missing: 0 };
    trip.days.forEach((d) => {
      const s = daySummary(d);
      MODE_KEYS.forEach((k) => { tot.byMode[k] += s.byMode[k]; tot.count[k] += s.count[k]; });
      tot.dist += s.dist; tot.missing += s.missing;
    });
    $("#places").innerHTML = `
      <li class="overview">
        ${trip.days.map((d, i) => {
          const s = daySummary(d);
          return `<div class="ov-day" data-goto="${i}">
            <div class="ov-title"><span class="dot" style="background:${colorOf(i)}"></span>Day ${i + 1} · ${esc(fmtDate(d.date))}</div>
            <div class="ov-places">${d.places.length ? d.places.map((p) => esc(p.name)).join(" → ") : "장소 없음"}</div>
            ${d.places.length ? `<div class="ov-meta">${esc(d.start)} 출발${d.legs.length ? ` · ${moveText(s)}` : ""} · ${fmtClock(s.end)} 종료${s.lates ? ` · <span style="color:var(--warn)">⚠ 늦는 곳 ${s.lates}곳</span>` : ""}</div>` : ""}
          </div>`;
        }).join("")}
        <div class="ov-meta" style="color:var(--muted)">전체 ${moveText(tot) || "이동 없음"}</div>
      </li>`;
  }

  function gmapsLink(day) {
    const ll = (p) => `${p.lat},${p.lng}`;
    const ps = day.places;
    const u = new URL("https://www.google.com/maps/dir/");
    u.searchParams.set("api", "1");
    u.searchParams.set("origin", ll(ps[0]));
    u.searchParams.set("destination", ll(ps[ps.length - 1]));
    if (ps[0].placeId) u.searchParams.set("origin_place_id", ps[0].placeId);
    if (ps[ps.length - 1].placeId) u.searchParams.set("destination_place_id", ps[ps.length - 1].placeId);
    const md = modeOf(day);
    const mid = ps.slice(1, -1).slice(0, 9); // 구글맵 링크는 경유지 9곳까지 (대중교통은 경유지 불가)
    if (mid.length && md !== "TRANSIT") u.searchParams.set("waypoints", mid.map(ll).join("|"));
    u.searchParams.set("travelmode", { DRIVE: "driving", WALK: "walking", TRANSIT: "transit" }[md]);
    return u.toString();
  }

  /* ---------- 지도 그리기 ---------- */
  function draw(fit = false) {
    if (!gmReady) return;
    overlays.forEach((o) => (o.setMap ? o.setMap(null) : (o.map = null)));
    overlays = [];
    const show = active === ALL ? trip.days.map((_, i) => i) : [active];
    const bounds = new google.maps.LatLngBounds();
    let any = false;

    show.forEach((di) => {
      const day = trip.days[di];
      const color = colorOf(di);
      day.legs.forEach((leg, li) => {
        const a = day.places[li], b = day.places[li + 1];
        if (!a || !b) return;
        let path;
        const routed = legMode(day, leg) !== "TRANSIT" && leg.poly && leg.key === legKey(day, li);
        if (routed) path = google.maps.geometry.encoding.decodePath(leg.poly);
        else path = [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }];
        path.forEach((pt) => bounds.extend(pt));
        const dashed = !routed;
        overlays.push(new google.maps.Polyline({ map, path, strokeColor: "#ffffff", strokeOpacity: dashed ? 0 : 0.9, strokeWeight: 8, zIndex: 1 }));
        overlays.push(new google.maps.Polyline({
          map, path, zIndex: 2,
          strokeColor: color, strokeOpacity: dashed ? 0 : 0.95, strokeWeight: 5,
          icons: dashed ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, strokeColor: color, scale: 3 }, offset: "0", repeat: "14px" }] : [],
        }));
      });
      day.places.forEach((p, pi) => {
        const el = document.createElement("div");
        el.className = "pin";
        el.style.background = color;
        el.innerHTML = `<span>${active === ALL ? `${di + 1}-${pi + 1}` : pi + 1}</span>`;
        if (active === ALL) { el.style.width = el.style.height = "34px"; }
        const m = new AdvancedMarker({ map, position: { lat: p.lat, lng: p.lng }, content: el, title: p.name, zIndex: 10 + pi });
        m.addListener("click", () => {
          if (active === ALL) { active = di; render(); draw(true); }
          focusPlace(p.id, true);
        });
        overlays.push(m);
        bounds.extend({ lat: p.lat, lng: p.lng });
        any = true;
      });
    });
    renderLegend(show);
    if (fit && any) {
      const pad = window.innerWidth < 860 ? 40 : 70;
      map.fitBounds(bounds, pad);
      google.maps.event.addListenerOnce(map, "idle", () => { if (map.getZoom() > 15) map.setZoom(15); });
    }
  }

  function renderLegend(show) {
    if (show.length < 2) { $("#legend").innerHTML = ""; return; }
    $("#legend").innerHTML = show.map((i) => `<span class="item"><span class="line" style="background:${colorOf(i)}"></span>Day ${i + 1}</span>`).join("");
  }

  function focusPlace(id, fromMap = false) {
    focusId = id;
    const day = curDay();
    if (!day) return;
    const p = day.places.find((x) => x.id === id);
    renderPlaces(day);
    if (!p) return;
    if (gmReady) {
      if (!fromMap) map.panTo({ lat: p.lat, lng: p.lng });
      const s = schedule(day)[day.places.indexOf(p)];
      infoWin.setContent(`<div class="iw"><b>${esc(p.name)}</b><small>${fmtClock(s.arrive)} – ${fmtClock(s.depart)} · ${fmtDur(Number(p.stay) || 0)} 머묾</small></div>`);
      infoWin.setPosition({ lat: p.lat, lng: p.lng });
      infoWin.open({ map });
    }
    document.querySelector(`.place[data-id="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /* ---------- 변경 동작 ---------- */
  // 사용자가 일정을 고쳤을 때
  function changed(day, { reroute = false, fit = false } = {}) {
    if (day) syncLegs(day);
    save(true);
    render();
    draw(fit);
    if (reroute && day) ensureRoute(day);
  }
  // 화면만 바뀔 때 (탭 이동 등)
  function view(fit = false) {
    render();
    draw(fit);
  }

  function addPlace(place, dayIndex = active) {
    if (dayIndex === ALL) dayIndex = 0;
    const day = trip.days[dayIndex];
    day.places.push({ id: uid(), stay: 60, fixed: "", ...place });
    active = dayIndex;
    focusId = day.places[day.places.length - 1].id;
    changed(day, { reroute: true, fit: day.places.length <= 2 });
    const added = day.places[day.places.length - 1];
    if (added.placeId) fetchJa(added).catch(() => {}); // 일본어 이름·주소 미리 받아 두기
    openPlace(added.id, true); // 추가하자마자 이름·메모를 정할 수 있게
    if (gmReady && day.places.length > 2) map.panTo({ lat: place.lat, lng: place.lng });
    document.querySelector(`.place[data-id="${focusId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    toast(`Day ${dayIndex + 1}에 '${place.name}' 추가했어요`);
  }

  function move(day, from, to) {
    if (to < 0 || to >= day.places.length || from === to) return;
    const [p] = day.places.splice(from, 1);
    day.places.splice(to, 0, p);
    changed(day, { reroute: true });
  }

  // 클릭 이벤트 위임
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab],[data-act],[data-goto],[data-menu],[data-legmode],#menuBtn,#saveAllBtn");
    if (!e.target.closest("#menu, #menuBtn")) $("#menu").hidden = true;
    // 장소 카드를 누르면 자세히 보기 팝업 (입력칸·버튼은 제외)
    const card = e.target.closest("#places .place");
    if (card && !e.target.closest("input, label, button, a, select, textarea, .num")) { openPlace(card.dataset.id); return; }
    if (!t) return;

    if (t.id === "menuBtn") { $("#menu").hidden = !$("#menu").hidden; return; }
    if (t.id === "saveAllBtn") { saveForAll(); return; }
    if (t.dataset.menu) { $("#menu").hidden = true; menuAction(t.dataset.menu); return; }

    if (t.dataset.tab) {
      if (t.dataset.tab === "add") {
        const last = trip.days[trip.days.length - 1];
        trip.days.push(newDay(addDays(last?.date, 1)));
        active = trip.days.length - 1;
        focusId = null;
        changed(curDay(), { fit: true });
        return;
      }
      active = Number(t.dataset.tab);
      focusId = null;
      infoWin?.close();
      view(true);
      return;
    }
    if (t.dataset.goto) { active = Number(t.dataset.goto); view(true); return; }

    const day = curDay();
    const act = t.dataset.act;
    if (act === "del-day") {
      if (!confirm(`Day ${active + 1} 일정을 삭제할까요?`)) return;
      trip.days.splice(active, 1);
      active = Math.min(active, trip.days.length - 1);
      changed(curDay(), { fit: true });
      return;
    }
    // 구간(장소 사이) 이동 수단·시간
    const legEl = t.closest(".leg");
    if (legEl && day) {
      const leg = day.legs[Number(legEl.dataset.leg)];
      if (!leg) return;
      if (t.dataset.legmode) {
        if (legMode(day, leg) === t.dataset.legmode) return;
        leg.mode = t.dataset.legmode;
        delete leg.manualMin; // 직접 입력한 시간은 이전 수단 기준이라 지움
        changed(day, { reroute: true });
      } else if (act === "leg-manual") {
        leg.manualMin = leg.key === legKey(day, Number(legEl.dataset.leg)) && !leg.fail ? Math.round((leg.sec || 0) / 60) : 0;
        changed(day);
        const inp = document.querySelector(`.leg[data-leg="${legEl.dataset.leg}"] input[data-legmin]`);
        inp?.focus(); inp?.select();
      } else if (act === "leg-auto") {
        delete leg.manualMin;
        changed(day);
      }
      return;
    }
    const li = t.closest(".place");
    if (!li || !day) return;
    const idx = day.places.findIndex((p) => p.id === li.dataset.id);
    if (act === "up") move(day, idx, idx - 1);
    else if (act === "down") move(day, idx, idx + 1);
    else if (act === "del") { day.places.splice(idx, 1); infoWin?.close(); changed(day, { reroute: true }); }
    else if (act === "ja-big") openJaBig(day.places[idx].id, "addr");
  });

  // 입력 변경
  document.addEventListener("change", (e) => {
    const t = e.target;
    const day = curDay();
    if (t.id === "tripTitle") { trip.title = t.value.trim() || "일본 여행"; save(true); document.title = trip.title; render(); return; }
    if (t.dataset.legmin !== undefined && day) {
      const leg = day.legs[Number(t.closest(".leg").dataset.leg)];
      if (!leg) return;
      if (t.value.trim() === "") delete leg.manualMin;
      else leg.manualMin = Math.max(0, Math.round(Number(t.value) || 0));
      changed(day);
      return;
    }
    if (t.dataset.day === "mode" && day) {
      const prev = modeOf(day), next = t.value;
      if (!MODES[next] || next === prev) return;
      const all = day.legs.length > 0 && confirm(`이 날의 모든 구간을 ${MODES[next].icon} ${MODES[next].label}(으)로 바꿀까요?\n(취소하면 지금 구간은 그대로 두고, 새로 생기는 구간에만 적용돼요)`);
      day.legs.forEach((l) => {
        if (all) { l.mode = next; if (next !== "TRANSIT") delete l.manualMin; }
        else l.mode = legMode(day, l); // 기존 구간은 지금 수단으로 고정
      });
      day.mode = next;
      changed(day, { reroute: true });
      return;
    }
    if (t.dataset.day && day) {
      day[t.dataset.day] = t.value;
      changed(day);
      return;
    }
    if (t.dataset.p && day) {
      const p = day.places.find((x) => x.id === t.closest(".place").dataset.id);
      if (!p) return;
      p[t.dataset.p] = t.dataset.p === "stay" ? Math.max(0, Number(t.value) || 0) : t.value;
      changed(day);
    }
  });

  // 드래그로 순서 바꾸기
  let dragId = null;
  const placesEl = $("#places");
  placesEl.addEventListener("dragstart", (e) => {
    const li = e.target.closest(".place");
    if (!li || !e.target.closest?.(".num")) return;
    dragId = li.dataset.id;
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
  });
  placesEl.addEventListener("dragover", (e) => {
    if (!dragId) return;
    e.preventDefault();
    placesEl.querySelectorAll(".drop-before").forEach((x) => x.classList.remove("drop-before"));
    e.target.closest(".place")?.classList.add("drop-before");
  });
  placesEl.addEventListener("drop", (e) => {
    e.preventDefault();
    const day = curDay();
    const target = e.target.closest(".place");
    if (!day || !dragId || !target) return;
    const from = day.places.findIndex((p) => p.id === dragId);
    let to = day.places.findIndex((p) => p.id === target.dataset.id);
    if (from < to) to -= 1;
    dragId = null;
    move(day, from, Math.max(0, to));
  });
  placesEl.addEventListener("dragend", () => { dragId = null; render(); });

  /* ---------- 메뉴 ---------- */
  function menuAction(a) {
    if (a === "sample") {
      if (trip.days.some((d) => d.places.length) && !confirm("지금 일정을 예시 일정(간사이 3일)으로 바꿀까요?")) return;
      trip = migrate(sampleTrip()); active = 0; focusId = null;
      changed(curDay(), { fit: true });
      trip.days.forEach((d) => ensureRoute(d));
    } else if (a === "export") {
      const blob = new Blob([JSON.stringify(trip, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement("a"), { href: url, download: `${trip.title || "trip"}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (a === "bundled") {
      if (!confirm("이 기기에서 바꾼 내용을 지우고 공유된 기본 일정으로 되돌릴까요?")) return;
      fetchLatest().then((b) => {
        if (!b) { toast("공유된 기본 일정을 불러오지 못했어요"); return; }
        adopt(b);
        toast("기본 일정으로 되돌렸어요");
      });
    } else if (a === "token") {
      openTokenDialog();
    } else if (a === "import") {
      $("#importFile").click();
    } else if (a === "key") {
      showKeySetup();
    } else if (a === "reset") {
      if (!confirm("모든 일정을 지울까요? 되돌릴 수 없어요. (필요하면 먼저 파일로 저장하세요)")) return;
      trip = newTrip(); active = 0; focusId = null;
      changed(curDay(), { fit: true });
    }
  }
  $("#importFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const t = JSON.parse(await f.text());
      if (!Array.isArray(t.days) || !t.days.length) throw new Error();
      trip = migrate(t); active = 0; focusId = null;
      changed(curDay(), { fit: true });
      trip.days.forEach((d) => ensureRoute(d));
      toast("일정을 불러왔어요");
    } catch { toast("일정 파일을 읽지 못했어요"); }
  });

  /* ---------- Google Maps 연결 ---------- */
  function showKeySetup(error = "") {
    const ov = $("#mapOverlay");
    ov.innerHTML = `
      <div class="setup">
        <h2>Google 지도 연결</h2>
        <p>지도와 자동차 경로를 보려면 Google Maps API 키가 필요해요. 키 발급 방법은 폴더 안 README.md에 정리해 두었어요.</p>
        <ol>
          <li>Google Cloud에서 프로젝트 만들고 결제 계정 연결</li>
          <li><b>Maps JavaScript API</b>, <b>Places API (New)</b>, <b>Routes API</b> 사용 설정</li>
          <li>API 키를 만들어 아래에 붙여넣기</li>
        </ol>
        <div class="row">
          <input id="keyInput" placeholder="AIza…" autocomplete="off" spellcheck="false" />
          <button class="btn primary" id="keySave">연결</button>
        </div>
        <p style="margin:10px 0 0;font-size:12px">키는 이 브라우저에만 저장돼요. 지도 없이도 왼쪽에서 일정은 계속 편집할 수 있어요.</p>
        ${error ? `<div class="err">${esc(error)}</div>` : ""}
      </div>`;
    ov.classList.add("show");
    $("#keySave").onclick = () => {
      const k = $("#keyInput").value.trim();
      if (!k) return;
      safeSet(KEY_STORE, k);
      location.reload(); // Maps 스크립트는 페이지당 한 번만 로드 가능
    };
  }

  function loadGoogle(key) {
    /* Google 공식 동적 로더 */
    ((g) => { var h, a, k, p = "The Google Maps JavaScript API", c = "google", l = "importLibrary", q = "__ib__", m = document, b = window; b = b[c] || (b[c] = {}); var d = b.maps || (b.maps = {}), r = new Set(), e = new URLSearchParams(), u = () => h || (h = new Promise(async (f, n) => { await (a = m.createElement("script")); e.set("libraries", [...r] + ""); for (k in g) e.set(k.replace(/[A-Z]/g, (t) => "_" + t[0].toLowerCase()), g[k]); e.set("callback", c + ".maps." + q); a.src = `https://maps.${c}apis.com/maps/api/js?` + e; d[q] = f; a.onerror = () => (h = n(Error(p + " could not load."))); a.nonce = m.querySelector("script[nonce]")?.nonce || ""; m.head.append(a); })); d[l] ? console.warn(p + " only loads once. Ignoring:", g) : (d[l] = (f, ...n) => r.add(f) && u().then(() => d[l](f, ...n))); })({ key, v: "weekly", language: "ko", region: "JP" });
  }

  async function initMap() {
    const { Map, InfoWindow } = await google.maps.importLibrary("maps");
    ({ AdvancedMarkerElement: AdvancedMarker } = await google.maps.importLibrary("marker"));
    const places = await google.maps.importLibrary("places");
    PlaceCls = places.Place;
    placesLib = places;
    await google.maps.importLibrary("geometry");

    map = new Map($("#map"), {
      center: { lat: 36.2, lng: 138.25 }, zoom: 5,
      mapId: "DEMO_MAP_ID",
      gestureHandling: "greedy",
      mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
      clickableIcons: true,
    });
    infoWin = new InfoWindow();
    gmReady = true;

    setupAutocomplete(places);
    map.addListener("click", onMapClick);

    draw(true);
    render();
    trip.days.forEach((d) => ensureRoute(d));
  }

  function setupAutocomplete(places) {
    const slot = $("#acSlot");
    if (!places.PlaceAutocompleteElement) {
      $("#addHint").textContent = "검색창을 불러오지 못했어요. 지도에서 장소를 눌러 추가하세요.";
      return;
    }
    const ac = new places.PlaceAutocompleteElement({ includedRegionCodes: ["jp"] });
    ac.setAttribute("placeholder", "가고 싶은 곳 검색 (예: 후시미 이나리)");
    slot.appendChild(ac);

    const handle = async (place) => {
      try {
        await place.fetchFields({ fields: ["displayName", "formattedAddress", "location", "id"] });
        addPlace({
          name: place.displayName || "이름 없는 장소",
          address: (place.formattedAddress || "").normalize("NFKC"),
          lat: place.location.lat(), lng: place.location.lng(),
          placeId: place.id,
        });
        try { ac.value = ""; } catch { /* 일부 버전은 읽기 전용 */ }
      } catch (err) {
        console.error(err);
        toast("장소 정보를 가져오지 못했어요 (Places API (New) 사용 설정 확인)");
      }
    };
    // 최신 이벤트명 / 이전 이벤트명 모두 대응
    ac.addEventListener("gmp-select", (ev) => ev.placePrediction && handle(ev.placePrediction.toPlace()));
    ac.addEventListener("gmp-placeselect", (ev) => ev.place && handle(ev.place));
  }

  async function onMapClick(e) {
    if (!e.latLng) return;
    let info = { name: "선택한 위치", address: "", lat: e.latLng.lat(), lng: e.latLng.lng() };
    if (e.placeId) {
      e.stop(); // 기본 정보창 대신 우리 창
      try {
        const pl = new PlaceCls({ id: e.placeId });
        await pl.fetchFields({ fields: ["displayName", "formattedAddress", "location"] });
        info = { name: pl.displayName, address: pl.formattedAddress || "", lat: pl.location.lat(), lng: pl.location.lng(), placeId: e.placeId };
      } catch { /* 좌표만 사용 */ }
    }
    const box = document.createElement("div");
    box.className = "iw";
    const targets = active === ALL ? trip.days.map((_, i) => i) : [active];
    box.innerHTML = `<b>${esc(info.name)}</b>${info.address ? `<small>${esc(info.address)}</small>` : "<small>&nbsp;</small>"}
      <div class="iw-actions">${targets.map((i) => `<button data-add="${i}">Day ${i + 1}에 추가</button>`).join("")}</div>`;
    box.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-add]");
      if (!b) return;
      let name = info.name;
      if (!info.placeId) { name = prompt("이 위치의 이름을 적어 주세요", "") ?? ""; if (!name.trim()) return; }
      infoWin.close();
      addPlace({ ...info, name: name.trim() }, Number(b.dataset.add));
    });
    infoWin.setContent(box);
    infoWin.setPosition(e.latLng);
    infoWin.open({ map });
  }

  /* ---------- 예시 일정 ---------- */
  function sampleTrip() {
    const base = addDays(today(), 30);
    const P = (name, lat, lng, stay, fixed = "") => ({ id: uid(), name, address: "", lat, lng, stay, fixed });
    const d1 = newDay(base), d2 = newDay(addDays(base, 1)), d3 = newDay(addDays(base, 2));
    d1.start = "10:00";
    d1.places = [P("오사카성", 34.6873, 135.5262, 90), P("우메다 스카이빌딩", 34.7053, 135.4898, 60), P("도톤보리", 34.6687, 135.5013, 120, "17:00")];
    d2.start = "08:00";
    d2.places = [P("후시미 이나리 신사", 34.9671, 135.7727, 90, "09:00"), P("기요미즈데라", 34.9949, 135.785, 90), P("아라시야마 대나무숲", 35.017, 135.6713, 90), P("킨카쿠지", 35.0394, 135.7292, 60)];
    d3.start = "09:00";
    d3.places = [P("나라 공원", 34.6851, 135.843, 90), P("도다이지", 34.689, 135.8398, 60), P("간사이 국제공항", 34.432, 135.2304, 0, "15:00")];
    return { title: "간사이 3일 자동차 여행", days: [d1, d2, d3] };
  }

  /* ---------- 공유 일정 받기 / 모두에게 저장 (GitHub) ---------- */
  const getToken = () => (safeGet(TOKEN_STORE) || "").trim();

  // 공유 일정으로 교체 (이 기기의 변경 없음 상태)
  function adopt(t) {
    trip = migrate(t);
    meta = { baseUpdatedAt: t.updatedAt || "", dirty: false, skip: "" };
    if (active >= trip.days.length) active = 0;
    focusId = null;
    infoWin?.close();
    save();
    document.title = trip.title;
    render();
    draw(true);
    trip.days.forEach((d) => ensureRoute(d));
  }

  // 비교용: 일정 내용만 (경로 캐시 제외)
  const sig = (t) => JSON.stringify([t.title, t.days.map((d) => [d.date, d.start, modeOf(d), d.note || "",
    d.places.map((p) => [p.name, p.lat, p.lng, Number(p.stay) || 0, p.fixed || "", p.memo || ""]),
    d.legs.map((l) => [legMode(d, l), hasManual(l) ? Number(l.manualMin) : null])])]);

  // 페이지를 열 때: 공유된 최신 일정과 이 기기의 일정을 맞춤
  async function syncFromShared() {
    const remote = await fetchLatest();
    if (!remote) return;
    migrate(remote);
    const rt = remote.updatedAt || "";
    if (!saved || saved.title === SAMPLE_TITLE) { adopt(remote); return; }
    if (!hadMeta) {
      // 이 기능 이전부터 쓰던 기기: 내용이 같으면 공유본으로, 다르면 '고친 내용 있음'으로
      if (sig(trip) === sig(remote)) { adopt(remote); return; }
      meta.dirty = true; saveMeta(); render();
    }
    const base = meta.baseUpdatedAt || "";
    if (rt === base || (rt && base && rt < base)) return; // 이미 최신 (Pages 캐시가 더 옛것일 수도)
    if (!rt) return; // 공유본에 저장 시각이 없으면 비교 불가 → 이 기기 것 유지
    if (!meta.dirty) { adopt(remote); toast("새로 저장된 일정을 불러왔어요"); return; }
    if (meta.skip === rt) return;
    const take = await choose("일정이 새로 저장됐어요",
      "다른 기기에서 일정이 업데이트됐어요. 이 기기에서 고친 내용도 있어요. 어느 쪽을 쓸까요?",
      [{ v: "remote", label: "새 일정 불러오기", primary: true }, { v: "local", label: "이 기기 것 유지" }]);
    if (take === "remote") { adopt(remote); toast("새 일정을 불러왔어요"); }
    else { meta.skip = rt; saveMeta(); }
  }

  const b64encode = (str) => {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(String(b64).replace(/\s/g, "")), (c) => c.charCodeAt(0)));
  const ghHeaders = (token) => ({ Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" });
  function ghError(status, writing = false) {
    if (status === 401) return new Error("토큰이 맞지 않거나 만료됐어요. '저장 권한 설정'에서 다시 넣어 주세요");
    if (status === 403 || status === 404) return new Error(writing ? "토큰에 쓰기 권한이 없어요 (Contents: Read and write 필요)" : "토큰으로 이 저장소를 볼 수 없어요 (okinawa_trip 저장소 선택 확인)");
    return new Error(`GitHub 응답 ${status}`);
  }
  async function ghGet(token) {
    const r = await fetch(`${GH_API}?ref=${GH.branch}`, { headers: ghHeaders(token), cache: "no-store" });
    if (!r.ok) throw ghError(r.status);
    const j = await r.json();
    let t = null;
    try { t = JSON.parse(b64decode(j.content)); } catch { /* 형식 오류 */ }
    return { sha: j.sha, trip: t };
  }

  let savingAll = false;
  async function saveForAll(force = false) {
    const token = getToken();
    if (!token) { openTokenDialog(); return; }
    if (savingAll) return;
    savingAll = true;
    const btn = $("#saveAllBtn");
    btn.disabled = true; btn.textContent = "저장 중…";
    try {
      const cur = await ghGet(token);
      const rt = cur.trip?.updatedAt || "";
      if (!force && rt !== (meta.baseUpdatedAt || "")) { await onConflict(cur.trip); return; }
      const updatedAt = new Date().toISOString();
      const startEdits = editCount;
      const out = { ...trip, updatedAt };
      const r = await fetch(GH_API, {
        method: "PUT",
        headers: { ...ghHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "일정 업데이트 (웹에서 저장)", content: b64encode(JSON.stringify(out, null, 1)), sha: cur.sha, branch: GH.branch }),
      });
      if (r.status === 409 || r.status === 422) { await onConflict(null); return; }
      if (!r.ok) throw ghError(r.status, true);
      trip.updatedAt = updatedAt;
      meta = { baseUpdatedAt: updatedAt, dirty: editCount !== startEdits, skip: "" };
      save();
      render();
      toast("저장했어요. 다른 기기에는 1~2분 뒤 보여요.");
    } catch (e) {
      console.error(e);
      toast(`저장하지 못했어요: ${e.message}`);
    } finally {
      savingAll = false;
      btn.disabled = false; btn.textContent = "모두에게 저장";
    }
  }

  // 다른 곳에서 먼저 저장된 경우
  async function onConflict(remoteTrip) {
    const v = await choose("일정이 먼저 바뀌었어요",
      "다른 기기(또는 다른 창)에서 일정이 먼저 저장됐어요. 어떻게 할까요?",
      [{ v: "reload", label: "최신 일정 불러오기" }, { v: "overwrite", label: "내 일정으로 덮어쓰기", primary: true }, { v: "", label: "취소" }]);
    if (v === "reload") {
      let t = remoteTrip;
      if (!t) { try { t = (await ghGet(getToken())).trip; } catch { t = await fetchLatest(); } }
      if (t && Array.isArray(t.days)) { adopt(t); toast("최신 일정을 불러왔어요"); } else toast("최신 일정을 불러오지 못했어요");
    } else if (v === "overwrite") {
      savingAll = false;
      await saveForAll(true);
    }
  }

  /* ---------- 일본어로 보기·듣기 ---------- */
  // 구글에 등록된 일본어 장소 이름 + 짧은 주소 (한 번 받으면 일정에 저장)
  const cleanAddr = (a) => String(a || "").normalize("NFKC").replace(/^日本、?\s*/, "").replace(/〒?\d{3}-\d{4}\s*/, "").trim();
  async function fetchJa(p) {
    if (!p.placeId) return null;
    if (!apiKey) throw new Error("Google API 키가 없어요");
    const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(p.placeId)}?languageCode=ja&regionCode=JP`, {
      headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "displayName,shortFormattedAddress,formattedAddress" },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
    const ja = { name: j.displayName?.text || "", addr: cleanAddr(j.shortFormattedAddress || j.formattedAddress) };
    trip.days.forEach((d) => d.places.forEach((q) => { if (q.placeId === p.placeId && !q.ja?.manual) q.ja = { ...ja }; }));
    save(); // 캐시 (이 기기 변경으로 치지 않음)
    return ja;
  }

  function speakJa(text) {
    if (!text) return;
    if (!("speechSynthesis" in window)) { toast("이 브라우저는 읽어주기를 지원하지 않아요"); return; }
    const ss = window.speechSynthesis;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ja-JP";
    u.rate = 0.85;
    const v = ss.getVoices().find((x) => /^ja[-_]/i.test(x.lang));
    if (v) u.voice = v;
    ss.speak(u);
  }

  // 장소 id로 (일자, 장소) 찾기
  function findPlace(id) {
    for (const d of trip.days) { const p = d.places.find((x) => x.id === id); if (p) return { day: d, p }; }
    return null;
  }
  // 일본어 정보 (없으면 구글에서 받아 옴)
  async function ensureJa(p) {
    if (p.ja && (p.ja.name || p.ja.addr)) return p.ja;
    if (!p.placeId) return null;
    return fetchJa(p);
  }

  /* ---------- 장소 팝업: 자세히 보기 / 수정 ---------- */
  function openPlace(id, edit = false) {
    const f = findPlace(id);
    if (!f) return;
    if (curDay() === f.day && gmReady) focusPlace(id);
    if (edit) { placeEditView(id); return; }
    placeView(id);
  }

  function placeView(id) {
    const f = findPlace(id);
    if (!f) return;
    const { day, p } = f;
    const i = day.places.indexOf(p);
    const s = schedule(day)[i];
    const jaRow = (kind, label) => {
      const v = p.ja?.[kind];
      return v ? `<div class="pv-ja-row"><button class="pv-ja" data-big="${kind}" lang="ja">${esc(v)}</button>
        <button class="btn spk" data-say="${esc(v)}" aria-label="${label} 일본어로 읽기">🔊</button></div>` : "";
    };
    dlg.dataset.sticky = "";
    openDialog(`
      <div class="pv-head"><span class="pv-num" style="background:${colorOf(trip.days.indexOf(day))}">${i + 1}</span><h2>${esc(p.name)}</h2></div>
      ${p.address ? `<p class="pv-addr">${esc(p.address)}</p>` : ""}
      <p class="pv-time">Day ${trip.days.indexOf(day) + 1} · ${fmtClock(s.arrive)} – ${fmtClock(s.depart)} (${fmtDur(Number(p.stay) || 0)} 머묾)</p>
      <div class="pv-sec">
        <div class="pv-label">🇯🇵 일본어 이름·상세주소 <small>누르면 크게 보여요</small></div>
        <div id="pvJa">${p.ja && (p.ja.name || p.ja.addr) ? jaRow("name", "이름") + jaRow("addr", "주소")
          : p.placeId ? `<p class="pv-muted">불러오는 중…</p>` : `<p class="pv-muted">구글에 등록되지 않은 장소예요. <b>수정</b>에서 일본어 이름·주소를 넣어 주세요.</p>`}</div>
      </div>
      <div class="pv-sec">
        <div class="pv-label">메모 <button class="pv-edit-memo" data-pmemo>✎ 메모 ${p.memo ? "수정" : "쓰기"}</button></div>
        ${p.memo ? `<p class="pv-memo" data-pmemo>${esc(p.memo)}</p>` : `<p class="pv-muted" data-pmemo>메모가 없어요. 눌러서 써 보세요.</p>`}
      </div>
      <div class="dlg-actions">
        <a class="btn" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}${p.placeId ? `&query_place_id=${encodeURIComponent(p.placeId)}` : ""}" target="_blank" rel="noopener">구글맵 ↗</a>
        <span class="spacer"></span>
        <button class="btn" data-close>닫기</button>
        <button class="btn primary" data-pedit="${p.id}">✎ 수정</button>
      </div>`);
    if (!(p.ja && (p.ja.name || p.ja.addr)) && p.placeId) {
      ensureJa(p).then(() => { if (dlg.open && $("#pvJa")) $("#pvJa").innerHTML = (jaRow("name", "이름") + jaRow("addr", "주소")) || `<p class="pv-muted">일본어 정보가 없어요.</p>`; renderPlaces(curDay() || day); })
        .catch((e) => { if ($("#pvJa")) $("#pvJa").innerHTML = `<p class="pv-muted">일본어 정보를 불러오지 못했어요 (${esc(e.message)})</p>`; });
    }
    dlg.onclick = (e) => {
      const big = e.target.closest("[data-big]");
      if (big) openJaBig(p.id, big.dataset.big);
      if (e.target.closest("[data-pedit]")) placeEditView(p.id);
      else if (e.target.closest("[data-pmemo]")) placeEditView(p.id, "memo");
    };
  }

  // 수정: 이름 · 장소 바꾸기(검색) · 메모 · 일본어 이름/주소
  function placeEditView(id, focusField = "") {
    const f = findPlace(id);
    if (!f) return;
    const { day, p } = f;
    let picked = null; // 검색으로 고른 새 장소
    const ja = p.ja || {};
    dlg.dataset.sticky = "1"; // 바깥을 눌러도 닫히지 않게 (입력 내용 보호)
    openDialog(`
      <h2>장소 수정</h2>
      <div class="pe-form">
        <label>장소 이름 <input id="peName" value="${esc(p.name)}" autocomplete="off" enterkeyhint="done"></label>
        <label>메모 <textarea id="peMemo" rows="4" placeholder="예: 주차장은 건물 뒤, 아기 의자 있음">${esc(p.memo || "")}</textarea></label>
        <label>일본어 이름 <small>${p.placeId ? "(비우면 구글에서 자동)" : "(구글에 없는 장소라 직접 넣어 주세요)"}</small>
          <input id="peJaName" lang="ja" value="${esc(ja.name || "")}" placeholder="例: 美ら海水族館" autocomplete="off"></label>
        <label>일본어 상세주소 <small>(짧게)</small>
          <input id="peJaAddr" lang="ja" value="${esc(ja.addr || "")}" placeholder="例: 本部町石川424" autocomplete="off"></label>
        <div class="pe-field">
          <span>장소 바꾸기 <small>(주소·장소 검색)</small></span>
          <div id="peSearch" class="ac-slot"></div>
          <div id="pePicked" class="pv-muted">${placesLib ? `지금: ${esc(p.address || p.name)}` : "지도가 연결되면 검색할 수 있어요."}</div>
        </div>
      </div>
      <div class="dlg-actions dlg-sticky">
        <button class="btn" data-pcancel>취소</button>
        <button class="btn primary" data-psave>저장</button>
      </div>`);
    if (focusField === "memo") {
      const m = $("#peMemo");
      m.focus({ preventScroll: true });
      m.setSelectionRange(m.value.length, m.value.length);
    }
    if (placesLib?.PlaceAutocompleteElement) {
      const ac = new placesLib.PlaceAutocompleteElement({ includedRegionCodes: ["jp"] });
      ac.setAttribute("placeholder", "새 장소 이름이나 주소 검색");
      $("#peSearch").appendChild(ac);
      const pick = async (place) => {
        try {
          await place.fetchFields({ fields: ["displayName", "formattedAddress", "location", "id"] });
          picked = { name: place.displayName || "", address: (place.formattedAddress || "").normalize("NFKC"), lat: place.location.lat(), lng: place.location.lng(), placeId: place.id };
          $("#pePicked").innerHTML = `새 장소: <b>${esc(picked.name)}</b> ${esc(picked.address)}`;
          const nameEl = $("#peName");
          if (nameEl.value.trim() === p.name) nameEl.value = picked.name; // 이름을 안 바꿨으면 새 장소 이름으로
          // 새 장소의 일본어는 저장 후 구글에서 다시 받음 (직접 넣은 값이 없을 때)
          $("#peJaName").value = ""; $("#peJaAddr").value = "";
        } catch (err) { console.error(err); toast("장소 정보를 가져오지 못했어요"); }
      };
      ac.addEventListener("gmp-select", (ev) => ev.placePrediction && pick(ev.placePrediction.toPlace()));
      ac.addEventListener("gmp-placeselect", (ev) => ev.place && pick(ev.place));
    }
    dlg.onclick = (e) => {
      if (e.target.closest("[data-pcancel]")) { placeView(id); return; }
      if (!e.target.closest("[data-psave]")) return;
      const name = $("#peName").value.trim() || p.name;
      const memo = $("#peMemo").value.trim();
      const jn = $("#peJaName").value.trim(), jaAddr = $("#peJaAddr").value.trim();
      p.name = name;
      p.memo = memo;
      let moved = false;
      if (picked) {
        Object.assign(p, { address: picked.address, lat: picked.lat, lng: picked.lng });
        if (picked.placeId) p.placeId = picked.placeId; else delete p.placeId;
        moved = true;
      }
      const oldJa = p.ja || {};
      if (jn || jaAddr) {
        if (moved || jn !== (oldJa.name || "") || jaAddr !== (oldJa.addr || "")) {
          p.ja = { name: jn, addr: jaAddr, manual: true };
          // 같은 위치(같은 숙소 등)의 다른 카드에도 함께 적용
          trip.days.forEach((d) => d.places.forEach((q) => { if (q !== p && ll5(q) === ll5(p)) q.ja = { ...p.ja }; }));
        }
      } else delete p.ja;
      changed(day, { reroute: moved, fit: moved });
      if (!p.ja && p.placeId) fetchJa(p).then(() => render()).catch(() => {});
      toast("장소를 수정했어요");
      placeView(id);
    };
    $("#peName").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
  }

  // 일본어 이름/주소를 아주 크게 + 읽어주기
  async function openJaBig(id, kind = "addr") {
    const f = findPlace(id);
    if (!f) return;
    const { p } = f;
    dlg.dataset.sticky = "";
    let ja = null, err = "";
    try { ja = await ensureJa(p); } catch (e) { err = e.message; }
    const text = ja?.[kind] || ja?.name || ja?.addr || "";
    if (!text) {
      openDialog(`<h2>🇯🇵 일본어</h2><p>${p.placeId ? `일본어 정보를 불러오지 못했어요${err ? ` (${esc(err)})` : ""}.` : "구글에 등록되지 않은 장소라 일본어 정보가 없어요. 수정에서 직접 넣어 주세요."}</p>
        <div class="dlg-actions"><button class="btn" data-back>뒤로</button></div>`);
    } else {
      const other = kind === "addr" ? ja.name : ja.addr;
      openDialog(`
        <p class="ja-hint">${esc(p.name)} · ${kind === "addr" ? "상세주소" : "장소 이름"}</p>
        <div class="ja-big" lang="ja">${esc(text)}</div>
        ${other ? `<div class="ja-sub" lang="ja">${esc(other)}</div>` : ""}
        <button class="btn primary ja-speak" data-say="${esc(text)}">🔊 일본어로 읽어주기</button>
        <div class="dlg-actions">
          <button class="btn" data-copy="${esc(text)}">복사</button>
          <span class="spacer"></span>
          <button class="btn" data-back>뒤로</button>
          <button class="btn" data-close>닫기</button>
        </div>`);
    }
    dlg.onclick = (e) => { if (e.target.closest("[data-back]")) placeView(id); };
  }

  document.addEventListener("click", (e) => {
    const s = e.target.closest("[data-say]");
    if (s) { speakJa(s.dataset.say); return; }
    const c = e.target.closest("[data-copy]");
    if (c) navigator.clipboard?.writeText(c.dataset.copy).then(() => toast("복사했어요. 내비·지도 앱 검색창에 붙여넣으세요"), () => toast("복사하지 못했어요"));
  });

  /* ---------- 대화상자 ---------- */
  const dlg = $("#dlg");
  function openDialog(html) {
    dlg.onclick = null;
    dlg.innerHTML = `<div class="dlg-body">${html}</div>`;
    if (!dlg.open) dlg.showModal ? dlg.showModal() : dlg.setAttribute("open", "");
    return dlg;
  }
  function closeDialog() { dlg.close ? dlg.close() : dlg.removeAttribute("open"); }
  dlg.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || (e.target === dlg && !dlg.dataset.sticky)) closeDialog();
  });
  dlg.addEventListener("close", () => { dlg.onclick = null; dlg.dataset.sticky = ""; window.speechSynthesis?.cancel(); });

  // 버튼 여러 개 중 고르기 → 고른 값 (닫으면 "")
  function choose(title, text, buttons) {
    return new Promise((resolve) => {
      openDialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p>
        <div class="dlg-actions">${buttons.map((b) => `<button class="btn ${b.primary ? "primary" : ""}" data-choose="${esc(b.v)}">${esc(b.label)}</button>`).join("")}</div>`);
      const done = (v) => { dlg.removeEventListener("close", onClose); dlg.removeEventListener("click", onClick); resolve(v); };
      const onClose = () => done("");
      const onClick = (e) => { const b = e.target.closest("[data-choose]"); if (b) { dlg.removeEventListener("close", onClose); closeDialog(); done(b.dataset.choose); } };
      dlg.addEventListener("close", onClose);
      dlg.addEventListener("click", onClick);
    });
  }

  function openTokenDialog(msg = "") {
    const has = !!getToken();
    openDialog(`
      <h2>저장 권한 설정</h2>
      <p>여기서 고친 일정을 가족 모두에게 보여 주려면 GitHub 토큰이 필요해요. <b>일정 주인만</b> 하면 돼요. 토큰은 이 브라우저에만 저장되고, 어디에도 올라가지 않아요.</p>
      <ol>
        <li>github.com 로그인 → 오른쪽 위 프로필 사진 → <b>Settings</b></li>
        <li>왼쪽 맨 아래 <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b></li>
        <li>이름은 아무거나, 만료일은 여행이 끝난 뒤로 (예: 2027-03-31)</li>
        <li>Repository access: <b>Only select repositories</b> → <b>${esc(GH.repo)}</b></li>
        <li>Permissions → Repository permissions → <b>Contents: Read and write</b></li>
        <li><b>Generate token</b> → 나온 토큰(github_pat_…)을 복사해 아래에 붙여넣기</li>
      </ol>
      ${has ? `<p class="ok">✓ 이 기기에 토큰이 저장돼 있어요. 새 토큰을 넣으면 바뀌어요.</p>` : ""}
      <div class="row">
        <input id="tokenInput" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false" />
        <button class="btn primary" id="tokenSave">저장</button>
      </div>
      <div class="err" id="tokenErr">${esc(msg)}</div>
      <div class="dlg-actions">
        ${has ? `<button class="btn ghost-danger" id="tokenClear">토큰 지우기</button>` : ""}
        <span class="spacer"></span>
        <button class="btn" data-close>닫기</button>
      </div>`);
    $("#tokenSave").onclick = async () => {
      const k = $("#tokenInput").value.trim();
      if (!k) return;
      const btn = $("#tokenSave");
      btn.disabled = true; btn.textContent = "확인 중…";
      try {
        await ghGet(k); // 읽기 권한 확인
        safeSet(TOKEN_STORE, k);
        closeDialog();
        renderSync();
        toast("저장 권한을 설정했어요. 이제 '모두에게 저장'을 쓸 수 있어요");
      } catch (e) {
        $("#tokenErr").textContent = e.message === "Failed to fetch" ? "GitHub에 연결하지 못했어요. 잠시 뒤 다시 해 주세요" : e.message;
      } finally { btn.disabled = false; btn.textContent = "저장"; }
    };
    const clr = $("#tokenClear");
    if (clr) clr.onclick = () => { safeSet(TOKEN_STORE, null); closeDialog(); renderSync(); toast("이 기기에서 토큰을 지웠어요"); };
  }

  /* ---------- 기타 ---------- */
  let toastTimer;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  /* ---------- 시작 ---------- */
  (async () => {
  if (saved && saved.title !== SAMPLE_TITLE) { document.title = trip.title; render(); }
  const cfgKey = (window.APP_CONFIG?.GOOGLE_MAPS_API_KEY || "").trim();
  apiKey = cfgKey || safeGet(KEY_STORE) || "";
  if (!apiKey) {
    showKeySetup();
  } else {
    window.gm_authFailure = () => {
      gmReady = false;
      if (!cfgKey) safeSet(KEY_STORE, null);
      showKeySetup("API 키가 거부됐어요. 키가 맞는지, Maps JavaScript API가 켜져 있는지, 키의 웹사이트 제한에 이 주소가 들어 있는지 확인해 주세요.");
    };
    loadGoogle(apiKey);
    initMap().catch((e) => { console.error(e); showKeySetup(`지도를 불러오지 못했어요: ${e.message}`); });
  }
  // 공유된 최신 일정 확인 (없거나 실패하면 이 기기의 일정 그대로)
  await syncFromShared();
  document.title = trip.title;
  render();
  })();
})();
