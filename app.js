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
  const CHECK = -2; // 준비물 탭
  const EDIT_STORE = "jtm.editMode";
  const CHECKS_STORE = "jtm.checks";     // 준비물 체크(이 기기만)
  const CHANGED_STORE = "jtm.changed";   // 새로 바뀐 장소 표시
  const WEATHER_STORE = "jtm.weather";
  const TAGS = { baby: "👶 수유실", wc: "🚻 화장실 편함", parking: "🅿️ 주차 쉬움", kids: "🧒 아이 동반 후기", chair: "🪑 아기의자 후기", rsv: "📞 예약 필요", cash: "💴 현금만", stairs: "🪜 계단 있음", walk: "🚶 많이 걸음", rent: "🚼 유모차 대여", trike: "🛺 트라이크", carry: "🐴 목마" };
  const MOVE = ["rent", "trike", "carry"]; // 아기 이동 수단 추천 (중복 가능)
  const isLodge = (p) => /숙소/.test(p?.name || "");
  const isFood = (p) => !!p && (p.tabelog || (p.tags || []).some((t) => t === "kids" || t === "rsv") || /점심|저녁|한잔|식당|소바/.test(p.name));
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
  const fmtLong = (iso) => { if (!iso) return ""; const d = new Date(iso + "T00:00"); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`; };
  // 단색 선 아이콘 (이모지 대신)
  const svg = (d, w = 18) => `<svg class="ic" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    phone: svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
    speak: svg('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'),
    nav: svg('<path d="m3 11 19-9-9 19-2-8z"/>'),
    chev: svg('<path d="m9 6 6 6-6 6"/>', 16),
    cal: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>', 24),
    map: svg('<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>', 24),
    check: svg('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>', 24),
    more: svg('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>', 24),
  };
  const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso + "T00:00"); return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`; };
  const addDays = (iso, n) => { const d = new Date((iso || today()) + "T00:00"); d.setDate(d.getDate() + n); return isoOf(d); };
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => isoOf(new Date());

  /* ---------- 상태 ---------- */
  // 이동 수단: 자동차·도보는 Routes API로 계산, 대중교통은 직접 입력한 시간 사용
  const MODES = {
    DRIVE: { icon: "🚗", label: "자동차", word: "운전", go: "차로" },
    TRANSIT: { icon: "🚌", label: "대중교통", word: "대중교통", go: "대중교통" },
    WALK: { icon: "🚶", label: "도보", word: "걷기", go: "걸어서" },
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
      if (m && typeof m === "object") return { baseUpdatedAt: m.baseUpdatedAt || "", dirty: !!m.dirty, skip: m.skip || "", hash: m.hash || "" };
    } catch { /* 무시 */ }
    return { baseUpdatedAt: "", dirty: false, skip: "", hash: "" };
  }
  const saveMeta = () => safeSet(META, JSON.stringify(meta));
  // edit=true: 사용자가 고친 것(이 기기에만 저장됨 표시). 경로 캐시 갱신은 edit 아님
  function save(edit = false) {
    if (edit) { meta.dirty = true; editCount++; }
    safeSet(STORE, JSON.stringify(trip));
    saveMeta();
  }
  // 최신 공유 일정: GitHub API(바로 반영) → 안 되면 Pages의 trip.json(최대 10분 캐시)
  // 마지막으로 받은 공유본의 지문. 파일을 고치고 updatedAt을 안 올려도 바뀐 걸 알아채려고 써요
  let lastHash = "";
  const hashOf = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return `${str.length}.${h.toString(36)}`; };
  async function fetchLatest() {
    const get = async (url, opts = {}) => {
      try {
        const r = await fetch(url, { cache: "no-store", ...opts, signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
        if (!r.ok) return null;
        const t = await r.json();
        if (!(t && Array.isArray(t.days) && t.days.length)) return null;
        lastHash = hashOf(JSON.stringify(t));
        return t;
      } catch { return null; }
    };
    const headers = { Accept: "application/vnd.github.raw+json" };
    return (await get(`${GH_API}?ref=${GH.branch}`, { headers })) || (await get("trip.json", { cache: "no-cache" }));
  }
  const colorOf = (i) => COLORS[i % COLORS.length];
  const curDay = () => (active < 0 ? null : trip.days[active]);
  let editMode = safeGet(EDIT_STORE) === "1";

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
      draw(active < 0 || trip.days[active] === day);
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
    document.body.classList.toggle("edit-mode", editMode);
    document.body.classList.toggle("view-mode", !editMode);
    document.body.classList.toggle("today-view", !editMode && !!curDay()?.places.length && curDay().date === nowJST().date);
    $("#tripTitle").value = trip.title;
    $("#tripTitle").readOnly = !editMode;
    $("#modeBtn").innerHTML = editMode ? "완료" : "편집";
    $("#modeBtn").classList.toggle("primary", editMode);
    renderSync();
    renderTabs();
    const day = curDay();
    $("#addBox").style.display = day && editMode ? "" : "none";
    if (active === CHECK) { renderChecklist(); return; }
    if (!day) { renderOverview(); return; }
    renderDayHead(day);
    renderPlaces(day);
    renderSummary(day);
  }

  // 저장 상태: 토큰이 있으면 '모두에게 저장' 버튼, 공유본과 다르면 '이 기기에만 저장됨'
  function renderSync() {
    const btn = $("#saveAllBtn");
    btn.hidden = !getToken() || !editMode;
    btn.classList.toggle("primary", meta.dirty);
  }
  const syncNote = () => (meta.dirty && editMode ? `<span class="sync-note" title="'모두에게 저장' 전까지는 이 기기에서만 보여요">이 기기에만 저장됨</span>` : "");

  function renderTabs() {
    const nd = nowJST().date;
    const tabs = [`<button class="tab ${active === ALL ? "active" : ""}" data-tab="${ALL}">전체</button>`];
    trip.days.forEach((d, i) => {
      const dt = d.date ? new Date(d.date + "T00:00") : null;
      const label = dt ? `${dt.getDate()}<small>${d.date === nd ? "오늘" : WEEK[dt.getDay()]}</small>` : `D${i + 1}`;
      tabs.push(`<button class="tab ${active === i ? "active" : ""} ${d.date === nd ? "today-tab" : ""}" data-tab="${i}" title="Day ${i + 1}">${label}${hasChanged(d) ? `<span class="chg-dot" title="새로 바뀐 곳 있음"></span>` : ""}</button>`);
    });
    tabs.push(`<button class="tab ${active === CHECK ? "active" : ""}" data-tab="check">준비</button>`);
    if (editMode) tabs.push(`<button class="tab add" data-tab="add">+ 일자</button>`);
    $("#tabs").innerHTML = tabs.join("");
    $("#tabs .tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    document.querySelectorAll("#tabbar [data-tb]").forEach((b) => b.classList.toggle("on",
      b.dataset.tb === "map" ? document.body.classList.contains("map-big") : !document.body.classList.contains("map-big") && (b.dataset.tb === "check" ? active === CHECK : b.dataset.tb === "plan" && active !== CHECK)));
  }

  let showPast = false, noteOpen = false;
  const rainCount = (day) => day.places.filter((p) => p.rain).length;
  // 예보 강수확률 50% 이상이거나, 오늘 지금 비가 오면
  const isRainy = (day) => (weatherOf(day.date)?.rain ?? 0) >= 50 || (day.date === nowJST().date && (curWx?.precip || 0) > 0);
  function openRain(day) {
    const sch = schedule(day);
    dlg.dataset.sticky = "";
    openDialog(`<h2>비 오면 이렇게</h2><p class="pv-muted">${esc(fmtLong(day.date))}${weatherOf(day.date) ? ` · 비 올 확률 ${weatherOf(day.date).rain ?? "-"}%` : ""}. 일정은 바뀌지 않아요.</p>
      <ul class="rain-list">${day.places.map((p, i) => p.rain ? `<li><small>${fmtClock(sch[i].arrive)}</small><b>${esc(p.name)}</b><span>${esc(p.rain)}</span></li>` : "").join("")}</ul>
      <div class="dlg-actions"><button class="btn primary" data-close>닫기</button></div>`);
    dlg.querySelector(".dlg-body").scrollTop = 0;
  }
  function renderDayHead(day) {
    const i = active;
    const isToday = day.date === nowJST().date;
    const title = (day.title || "").trim();
    const head = editMode ? `
      <div class="dh-top"><span class="dh-date">Day ${i + 1} · ${esc(fmtLong(day.date))}</span>
        ${trip.days.length > 1 ? `<button class="link danger" data-act="del-day">일자 삭제</button>` : ""}</div>
      <div class="group form">
        <label class="g-row"><span>제목</span><input data-day="title" value="${esc(title)}" placeholder="예: 수족관 가는 날" autocomplete="off" enterkeyhint="done"></label>
        <label class="g-row"><span>날짜</span><input type="date" data-day="date" value="${esc(day.date)}"></label>
        <label class="g-row"><span>출발 시간</span><input type="time" data-day="start" value="${esc(day.start)}"></label>
        <label class="g-row"><span>기본 이동</span><select data-day="mode">
          ${MODE_KEYS.map((k) => `<option value="${k}" ${modeOf(day) === k ? "selected" : ""}>${MODES[k].label}</option>`).join("")}
        </select></label>
        <label class="g-row col"><span>이날 메모</span><textarea data-day="note" rows="3" placeholder="예: 9:00 체크아웃. 아기는 출발 뒤 차에서 낮잠.">${esc(day.note || "")}</textarea></label>
      </div>` : `
      <div class="dh-top"><span class="dh-date">${esc(fmtLong(day.date))}${isToday ? " · 오늘" : ""}</span>
        ${day.places.length >= 2 ? `<a class="link" href="${gmapsLink(day)}" target="_blank" rel="noopener">구글맵 경로</a>` : ""}</div>
      <h1 class="dh-title">${title ? esc(title) : `Day ${i + 1}`}</h1>
      <div class="dh-sub">${title ? `Day ${i + 1} · ` : ""}${esc(day.start)} 출발 · ${MODES[modeOf(day)].label}</div>
      ${!day.note ? "" : isToday ? `<details class="note-fold" ${noteOpen ? "open" : ""}><summary>오늘 메모 보기</summary><p class="day-note">${esc(day.note)}</p></details>` : `<p class="day-note">${esc(day.note)}</p>`}
      ${rainCount(day) ? `<button class="rain-btn ${isRainy(day) ? "on" : ""}" data-act="rain-plan">${isRainy(day) ? "비 예보가 있어요 · " : ""}비 오면 어디로? <b>${rainCount(day)}곳</b></button>` : ""}`;
    const sch = day.places.length ? schedule(day) : [];
    const today = isToday && day.places.length ? renderToday(day, sch) : "";
    // 여행 당일(보기 모드)에는 다음 목적지가 맨 위
    $("#dayHead").innerHTML = (editMode ? "" : today) + (today && !editMode ? `<div class="today-gap"></div>` : "") + weatherCard(day) + head + (today && editMode ? `<div class="sec-h">다음 목적지</div>${today}` : "")
      + (day.places.length ? `<div class="sec-h">일정</div>` : "");
  }

  function renderPlaces(day) {
    const list = $("#places");
    if (!day.places.length) {
      list.innerHTML = `<li class="empty">아직 장소가 없어요.<br>${editMode ? "위 검색창에서 가고 싶은 곳을 찾거나<br>지도에서 장소를 눌러 추가해 보세요." : "오른쪽 위 '편집'을 눌러 장소를 추가해 보세요."}</li>`;
      return;
    }
    const sch = schedule(day);
    const color = colorOf(active);
    const busy = routing.has(day.id);
    const html = [];
    const rainy = isRainy(day);
    // 당일에는 끝난 일정을 한 줄로 접고, 지금 있는 곳을 표시
    const live = !editMode && day.date === nowJST().date;
    const m = nowJST().min;
    let cur = live ? sch.findIndex((x) => x.depart > m) : -1;
    if (live && cur < 0) cur = day.places.length; // 모두 끝남
    const nPast = live ? cur : 0;
    const fold = nPast > 0 && !showPast;
    const marks = editMode ? [] : babyRoutine().filter((x) => /간식|밤잠|취침/.test(x.label) && x.t > sch[0].arrive && x.t < sch[sch.length - 1].arrive);
    const markUpTo = (t) => { while (marks.length && marks[0].t <= t) { const x = marks.shift(); html.push(`<li class="baby-mark"><span>${fmtClock(x.t)}</span>아기 ${esc(x.label)}</li>`); } };
    if (nPast > 0) html.push(`<li class="past-fold"><button data-act="past" aria-expanded="${!fold}"><span>지난 일정 <b>${nPast}곳</b></span><i>${fold ? "펴기" : "접기"}</i></button></li>`);
    if (fold) while (marks.length && marks[0].t <= m) marks.shift();
    day.places.forEach((p, i) => {
      if (i < nPast && fold) return;
      if (i > 0) { markUpTo(sch[i - 1].depart); html.push(legRow(day, i - 1, color, busy, sch)); markUpTo(sch[i].arrive); }
      const s = sch[i];
      const flags = []; // 행동이 필요한 것만 색으로
      if (p.critical && p.fixed) flags.push(`<span class="flag crit">${esc(p.fixed)}까지 꼭 도착</span>`);
      if (s.late > 0) flags.push(`<span class="flag red">희망보다 ${fmtDur(s.late)} 늦음</span>`);
      const hi = hoursIssue(day, p, s);
      if (hi) flags.push(`<span class="flag orange" title="${esc(hi.text)}">영업시간 확인</span>`);
      if (napFlag(p, s)) flags.push(`<span class="flag purple">낮잠 시간</span>`);
      if (p.tags?.includes("rsv")) flags.push(isDone("rsv:" + p.id) ? `<span class="flag green">예약 완료</span>` : `<span class="flag orange">예약 필요</span>`);
      const info = [];
      if (s.wait > 0) info.push(`${fmtDur(s.wait)} 여유`);
      if (p.tags?.length) info.push(...p.tags.filter((t) => TAGS[t] && t !== "rsv" && !MOVE.includes(t)).map((t) => TAGS[t].replace(/^\S+\s/, "")));
      const chg = isChanged(p.id);
      const same = s.arrive === s.depart;
      const here = live && i === cur && s.arrive <= m;
      const state = `${i < nPast ? "past" : ""} ${here ? "now" : ""}`;
      // 그날 다시 들르는 숙소는 얇은 한 줄로 (누르면 자세히)
      if (!editMode && isLodge(p) && !flags.length && (i === 0 || day.places.slice(0, i).some((q) => q.name === p.name))) {
        html.push(`<li class="place slim ${focusId === p.id ? "focus" : ""} ${chg ? "changed" : ""} ${state}" data-id="${p.id}">
          <div class="p-time"><span class="t1">${fmtClock(s.arrive)}</span></div>
          <div class="p-main"><span class="p-name">${esc(p.name.replace(/\s*\(숙소\)/, ""))}</span>${here ? `<span class="now-label">지금</span>` : ""}${p.memo ? `<span class="slim-memo">${esc(p.memo)}</span>` : ""}</div>
          <div class="p-chev view-only">${IC.chev}</div></li>`);
        return;
      }
      html.push(`
        <li class="place ${state} ${focusId === p.id ? "focus" : ""} ${chg ? "changed" : ""} ${i > 0 && isLodge(p) && !editMode ? "lodge" : ""}" data-id="${p.id}">
          <div class="p-time"><span class="t1">${fmtClock(s.arrive)}</span>${same ? "" : `<span class="t2">${fmtClock(s.depart)}</span>`}</div>
          <div class="p-main">
            <div class="p-name" title="눌러서 자세히 보기"><span class="num" style="--c:${color}" title="${editMode ? "끌어서 순서 바꾸기" : ""}" ${editMode ? 'draggable="true"' : ""}>${i + 1}</span>${esc(p.name)}${here ? `<span class="now-label">지금</span>` : ""}${chg ? `<span class="chg-label">바뀜</span>` : ""}</div>
            ${p.memo ? `<div class="p-memo">${esc(p.memo)}</div>` : ""}
            ${flags.length ? `<div class="p-flags">${flags.join("")}</div>` : ""}
            ${info.length ? `<div class="p-info">${info.map(esc).join(" · ")}</div>` : ""}
            ${moveTags(p).length ? `<div class="p-move">${moveTags(p).map((t) => `<span class="mv mv-${t}">${TAGS[t]}</span>`).join("")}</div>` : ""}
            ${!editMode && (p.guide?.order?.length || shopAt(p.id).length) ? `<div class="p-must">${p.guide?.order?.length ? `🍴 ${esc(p.guide.order.slice(0, 2).map((o) => o.item).join(" · "))}` : ""}${shopAt(p.id).length ? `<span>🛍 살 것 ${shopAt(p.id).filter((x) => !isDone("buy:" + x.id)).length}/${shopAt(p.id).length}</span>` : ""}</div>` : ""}
            ${p.rain && (rainy || editMode) ? `<div class="p-rain ${rainy ? "on" : ""}">비 오면 · ${esc(p.rain)}</div>` : ""}
            ${p.ja?.addr && !editMode ? `<button class="p-ja" data-act="ja-big" lang="ja" title="큰 글자로 보기">${esc(p.ja.addr)}</button>` : ""}
            ${p.address && editMode ? `<div class="p-addr">${esc(p.address)}</div>` : ""}
            <div class="p-inputs edit-only">
              <label class="field">머무는 시간 <input type="number" min="0" step="10" inputmode="numeric" data-p="stay" value="${Number(p.stay) || 0}"><span class="unit">분</span></label>
              <label class="field">희망 도착 <input type="time" data-p="fixed" value="${esc(p.fixed || "")}"></label>
            </div>
          </div>
          <div class="p-chev view-only">${IC.chev}</div>
          <div class="p-actions edit-only">
            <button class="mini" data-act="up" aria-label="위로" ${i === 0 ? "disabled" : ""}>▲</button>
            <button class="mini" data-act="down" aria-label="아래로" ${i === day.places.length - 1 ? "disabled" : ""}>▼</button>
            <button class="mini" data-act="del" aria-label="삭제">✕</button>
          </div>
        </li>`);
    });
    list.innerHTML = html.join("");
  }

  function legRow(day, li, color, busy, sch) {
    const leg = day.legs[li];
    const md = legMode(day, leg);
    const a = day.places[li], b = day.places[li + 1];
    const napMove = sch && napOverlap(sch[li].depart, sch[li].depart + legMin(day, leg)) ? `<span class="leg-nap">낮잠과 겹쳐요</span>` : "";
    if (!editMode) {
      // 보기 모드: 수단 아이콘 + 시간만
      let txt;
      if (md === "TRANSIT") txt = hasManual(leg) ? fmtDur(Number(leg.manualMin)) : "시간 미정";
      else if (hasManual(leg)) txt = fmtDur(Number(leg.manualMin));
      else if (leg.key !== legKey(day, li)) txt = "계산 중…";
      else if (leg.fail) txt = "경로 없음";
      else txt = `${fmtDur(leg.sec / 60)} · ${fmtKm(leg.m)}`;
      return `<li class="leg view ${md === "TRANSIT" ? "transit" : ""}" data-leg="${li}" style="--leg-color:${color}">
        <span class="leg-txt">${MODES[md].go} ${txt}</span>${napMove}
        ${md === "TRANSIT" ? `<a class="leg-link" href="https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&travelmode=transit" target="_blank" rel="noopener">대중교통 경로 ↗</a>` : ""}
      </li>`;
    }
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
      else if (leg.fail) auto = "경로를 찾지 못했어요 (페리·항공 구간일 수 있어요)";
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
      <div class="leg-info">${info}${napMove}</div>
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
      ${s.lates ? `<span style="color:var(--warn)">늦는 곳 ${s.lates}곳</span>` : ""}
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
    const now = nowJST();
    const first = trip.days[0]?.date, last = trip.days[trip.days.length - 1]?.date;
    let banner = "";
    if (first && now.date < first) {
      const dd = Math.round((new Date(first + "T00:00") - new Date(now.date + "T00:00")) / 86400000);
      banner = `<div class="ov-banner"><b>D-${dd}</b><span>${esc(fmtLong(first))} 출발</span></div>`;
    } else if (first && now.date <= last) {
      const ti = trip.days.findIndex((d) => d.date === now.date);
      if (ti >= 0) banner = `<div class="ov-banner" data-goto="${ti}"><b>오늘은 Day ${ti + 1}</b><span>${esc(trip.days[ti].title || "")} · 눌러서 보기</span></div>`;
    }
    $("#places").innerHTML = `
      <li class="overview">
        ${banner}
        ${trip.days.map((d, i) => {
          const s = daySummary(d);
          const crit = d.places.filter((p) => p.critical && p.fixed).map((p) => `${esc(p.fixed)} ${esc(p.name)}`);
          const w = weatherText(d.date, true);
          return `<div class="ov-day" data-goto="${i}">
            <div class="ov-sub"><span class="dot" style="background:${colorOf(i)}"></span>Day ${i + 1} · ${esc(fmtDate(d.date))}${d.date === now.date ? ` <b class="ov-today">오늘</b>` : ""}${hasChanged(d) ? `<span class="chg-dot"></span>` : ""}${w ? `<span class="ov-w">${w}</span>` : ""}</div>
            <div class="ov-title">${esc(d.title || d.places.find((p) => !/숙소|공항/.test(p.name))?.name || `Day ${i + 1}`)}</div>
            ${crit.length ? `<div class="ov-crit">${crit.join(" · ")}</div>` : ""}
            <div class="ov-places">${d.places.length ? d.places.map((p) => esc(p.name)).join(" → ") : "장소 없음"}</div>
            ${d.places.length ? `<div class="ov-meta">${esc(d.start)} 출발${d.legs.length ? ` · ${moveText(s)}` : ""} · ${fmtClock(s.end)} 종료${s.lates ? ` · <span style="color:var(--warn)">늦는 곳 ${s.lates}곳</span>` : ""}</div>` : ""}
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
    const show = active < 0 ? trip.days.map((_, i) => i) : [active];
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
        el.innerHTML = `<span>${active < 0 ? `${di + 1}-${pi + 1}` : pi + 1}</span>`;
        if (active < 0) { el.style.width = el.style.height = "34px"; }
        const m = new AdvancedMarker({ map, position: { lat: p.lat, lng: p.lng }, content: el, title: p.name, zIndex: 10 + pi });
        m.addListener("click", () => {
          if (active < 0) { active = di; render(); draw(true); }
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
      infoWin.setContent(iwPlace(day, p));
      infoWin.setPosition({ lat: p.lat, lng: p.lng });
      infoWin.open({ map });
      iwPid = p.id;
    }
    document.querySelector(`.place[data-id="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /* ---------- 타베로그 (메뉴·후기) ---------- */
  function tabelogOf(p) {
    if (p.tabelog) {
      // 저장된 주소가 /kr/·/en/ 등이어도 일본어 원본 주소(jp)로 맞춘 뒤, 화면 링크는 한국어판(/kr/)으로 열어요.
      const jp = p.tabelog.replace(/[?#].*$/, "").replace(/\/?$/, "/").replace(/^https:\/\/(s\.)?tabelog\.com\/(kr|en|cn|tw|th)\//, "https://tabelog.com/");
      const b = jp.replace("https://tabelog.com/", "https://tabelog.com/kr/");
      return { home: b, menu: b + "dtlmenu/", review: b + "dtlrvwlst/", jp };
    }
    if (!isFood(p)) return null;
    // 타베로그에 없는 식당·카페는 구글맵 장소 페이지(리뷰·메뉴 사진)로 연결해요. 폰에선 구글맵 앱으로 열려요.
    return { gmaps: gmapsPlaceUrl(p) };
  }
  function gmapsPlaceUrl(p) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.ja?.name || `${p.lat},${p.lng}`)}${p.placeId ? `&query_place_id=${encodeURIComponent(p.placeId)}` : ""}`;
  }
  function tabelogBtns(p, cls = "btn") {
    const t = tabelogOf(p);
    if (!t) return "";
    if (t.gmaps) return `<a class="${cls}" href="${esc(t.gmaps)}" target="_blank" rel="noopener">구글맵 리뷰·메뉴 ↗</a>`;
    return `<a class="${cls}" href="${esc(t.menu)}" target="_blank" rel="noopener">메뉴</a><a class="${cls}" href="${esc(t.review)}" target="_blank" rel="noopener">후기</a><a class="${cls}" href="${esc(t.home)}" target="_blank" rel="noopener">가게 정보 ↗</a>`;
  }

  /* ---------- 지도 말풍선 ---------- */
  let iwPid = null;
  const fmtLeft = (min) => (min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? ` ${min % 60}분` : ""}` : `${Math.max(1, min)}분`);
  // 시간 맥락에 따라: 지금 여기 / 다음 목적지 / 오늘 나중 / 다녀온 곳 / 다른 날
  function iwPlace(day, p) {
    const i = day.places.indexOf(p), sch = schedule(day), s = sch[i];
    const di = trip.days.indexOf(day), color = colorOf(di);
    const now = nowJST(), isToday = day.date === now.date, m = now.min;
    let status = "", bar = "", here = false;
    if (isToday) {
      const ci = day.places.findIndex((_, k) => sch[k].depart > m); // 지금 또는 다음
      const atStart = ci === 0 && sch[0].arrive > m;
      if (s.depart <= m && !(i === 0 && atStart)) status = `<div class="iw-st done">다녀온 곳 · ${fmtClock(s.depart)} 출발</div>`;
      else if (s.arrive <= m || (i === 0 && atStart)) {
        here = true;
        const left = s.depart - m;
        status = `<div class="iw-st now">지금 여기 · ${fmtClock(s.depart)} 출발까지 <b>${fmtLeft(left)}</b></div>`;
        const stay = s.depart - s.arrive;
        if (stay > 0 && s.arrive <= m) bar = `<div class="iw-bar"><i style="width:${Math.min(100, Math.round(((m - s.arrive) / stay) * 100))}%"></i></div>`;
      } else {
        const nextI = atStart ? 1 : sch[ci]?.arrive <= m ? ci + 1 : ci;
        const isNext = i === nextI;
        status = `<div class="iw-st ${isNext ? "next" : ""}">${isNext ? "다음 목적지 · " : ""}${fmtClock(s.arrive)} 도착 · <b>${fmtLeft(s.arrive - m)} 뒤</b></div>`;
      }
    } else {
      status = `<div class="iw-st plain">Day ${di + 1} · ${esc(fmtDate(day.date))} · ${fmtClock(s.arrive)}${s.depart > s.arrive ? `–${fmtClock(s.depart)}` : ""}</div>`;
    }
    const facts = [];
    const gone = isToday && s.depart <= m && !here;
    if (isToday && !here && !gone) facts.push(`${fmtClock(s.arrive)}${s.depart > s.arrive ? `–${fmtClock(s.depart)} · ${fmtDur(s.depart - s.arrive)} 머묾` : " 출발"}`);
    if (i > 0 && !here && !gone) {
      const lm = legMin(day, day.legs[i - 1]), md = legMode(day, day.legs[i - 1]);
      if (lm) facts.push(`앞 장소에서 ${MODES[md].go} ${fmtDur(lm)}`);
    }
    const ht = hoursText(day, p);
    if (ht) facts.push(/영업/.test(ht) ? ht : `영업 ${ht}`);
    // 지도 위 공간이 좁아서 두 줄로 묶음
    if (facts.length > 1) facts.splice(0, facts.length, facts.join(" · "));
    const flags = [];
    if (p.critical && p.fixed) flags.push(`<span class="flag crit">${esc(p.fixed)}까지 꼭 도착</span>`);
    if (s.late > 0) flags.push(`<span class="flag red">희망보다 ${fmtDur(s.late)} 늦음</span>`);
    const hi = hoursIssue(day, p, s);
    if (hi) flags.push(`<span class="flag orange">${esc(hi.text)}</span>`);
    if (napFlag(p, s)) flags.push(`<span class="flag purple">낮잠 시간</span>`);
    if (p.tags?.includes("rsv")) flags.push(`<span class="flag orange">예약 필요</span>`);
    const tel = telOf(p);
    const md = i > 0 ? legMode(day, day.legs[i - 1]) : "DRIVE";
    const box = document.createElement("div");
    box.className = "iw";
    box.innerHTML = `
      <div class="iw-head"><span class="iw-num" style="background:${color}">${i + 1}</span><b data-iw="more">${esc(p.name)}</b>
        <button class="iw-x" data-iw="close" aria-label="닫기">${svg('<path d="M6 6l12 12M18 6 6 18"/>', 14)}</button></div>
      ${status}${bar}
      ${facts.length ? `<div class="iw-facts">${facts.map(esc).join("<br>")}</div>` : ""}
      ${flags.length ? `<div class="iw-flags">${flags.join("")}</div>` : ""}
      ${p.memo && !flags.length ? `<div class="iw-memo">${esc(p.memo)}</div>` : ""}
      <div class="iw-actions">
        <a class="iw-btn primary" href="${navUrl(p, md)}" target="_blank" rel="noopener">${IC.nav}길안내</a>
        <button class="iw-btn" data-iw="more">자세히</button>
        ${(() => { const t = tabelogOf(p); return t ? `<a class="iw-btn" href="${esc(t.home || t.gmaps)}" target="_blank" rel="noopener">${t.home ? "타베로그" : "구글 리뷰"}</a>` : ""; })()}
        ${tel ? `<a class="iw-btn icon" href="tel:${esc(tel.replace(/[^\d+]/g, ""))}" aria-label="전화">${IC.phone}</a>` : ""}
      </div>`;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-iw]");
      if (!b) return;
      if (b.dataset.iw === "close") { infoWin.close(); iwPid = null; }
      else openPlace(p.id);
    });
    return box;
  }
  // 1분마다: 오늘 화면의 남은 시간·다음 목적지·말풍선 새로 그림
  setInterval(() => {
    const day = curDay();
    if (!day || day.date !== nowJST().date || document.hidden) return;
    renderDayHead(day);
    if (!editMode) renderPlaces(day); // '지금' 표시와 지난 일정 접기
    if (iwPid && gmReady && infoWin.isOpen) { const p = day.places.find((x) => x.id === iwPid); if (p) infoWin.setContent(iwPlace(day, p)); }
  }, 60e3);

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
    if (dayIndex < 0) dayIndex = 0;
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
    const t = e.target.closest("[data-tab],[data-act],[data-goto],[data-menu],[data-legmode],[data-nav],#menuBtn,#saveAllBtn,#modeBtn");
    if (!e.target.closest("#menu, #menuBtn, [data-tb='more']")) $("#menu").hidden = true;
    // 아래 탭바 (모바일)
    const tb = e.target.closest("[data-tb]");
    if (tb) {
      const k = tb.dataset.tb;
      if (k === "more") { $("#menu").hidden = !$("#menu").hidden; return; }
      const big = k === "map";
      if (big && document.body.classList.contains("map-big")) { document.body.classList.remove("map-big"); renderTabs(); return; }
      document.body.classList.toggle("map-big", big);
      if (k === "check") active = CHECK;
      else if (k === "plan" && active === CHECK) { const ti = trip.days.findIndex((d) => d.date === nowJST().date); active = ti >= 0 ? ti : ALL; }
      if (!big) $("#panel").scrollTo({ top: 0, behavior: "smooth" });
      view(big);
      return;
    }
    // 장소 카드를 누르면 자세히 보기 팝업 (입력칸·버튼은 제외)
    const op = e.target.closest("[data-open]");
    if (op && !e.target.closest("a, button")) { openPlace(op.dataset.open); return; }
    const card = e.target.closest("#places .place");
    if (card && !e.target.closest(editMode ? "input, label, button, a, select, textarea, .num" : "input, label, button, a, select, textarea")) { openPlace(card.dataset.id); return; }
    if (!t) return;

    if (t.id === "menuBtn") { $("#menu").hidden = !$("#menu").hidden; return; }
    if (t.id === "saveAllBtn") { saveForAll(); return; }
    if (t.id === "modeBtn") {
      editMode = !editMode;
      safeSet(EDIT_STORE, editMode ? "1" : null);
      infoWin?.close();
      view();
      toast(editMode ? "편집 모드예요. 다 고치면 '완료'를 눌러 주세요" : "보기 모드예요");
      return;
    }
    if (t.dataset.nav) { openBig(t.dataset.nav, t.dataset.kind || "tel"); return; }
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
      active = t.dataset.tab === "check" ? CHECK : Number(t.dataset.tab);
      showPast = false;
      focusId = null;
      infoWin?.close();
      view(true);
      return;
    }
    if (t.dataset.goto) { active = Number(t.dataset.goto); view(true); if (t.dataset.pid) openPlace(t.dataset.pid); return; }

    const day = curDay();
    const act = t.dataset.act;
    if (act === "past") { showPast = !showPast; renderPlaces(day); return; }
    if (act === "rain-plan") { openRain(day); return; }
    if (act === "sos") { openSos(); return; }
    if (act === "ck-tab") { ckTab = t.dataset.k; renderChecklist(); return; }
    if (act && act.startsWith("chk-")) { checklistAction(act, t); return; }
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
    else if (act === "ja-big") openBig(day.places[idx].id, "addr");
  });

  document.addEventListener("toggle", (e) => { if (e.target.matches?.(".note-fold")) noteOpen = e.target.open; }, true);

  // 입력 변경
  document.addEventListener("change", (e) => {
    const t = e.target;
    const day = curDay();
    if (t.dataset.done) { setDone(t.dataset.done, t.checked); return; }
    if (t.id === "giftN") { const n = Math.max(0, Math.round(Number(t.value) || 0)); trip.settings ||= {}; if (n) trip.settings.giftN = n; else delete trip.settings.giftN; sharedChanged(); renderChecklist(); return; }
    if (t.dataset.chk) { const c = loadChecks(); c[t.dataset.chk] = t.checked; safeSet(CHECKS_STORE, JSON.stringify(c)); renderChecklist(); return; }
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
    if (t.dataset.day === "note" && day) {
      const v = t.value.trim();
      if (v === (day.note || "")) return;
      if (v) day.note = v; else delete day.note;
      save(true); renderSync(); renderSummary(day);
      toast("이날 메모를 저장했어요");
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
    if (a !== "admin" && dlg.open) closeDialog();
    if (a === "sos") { openSos(); return; }
    if (a === "admin") { openAdmin(); return; }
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
    } else if (a === "settings") {
      openSettings();
    } else if (a === "phrases") {
      openPhrases();
    } else if (a === "install") {
      openInstall();
    } else if (a === "import") {
      $("#importFile").click();
    } else if (a === "key") {
      document.body.classList.add("map-big"); renderTabs(); // 입력칸이 지도 자리에 나와서 지도를 크게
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
    infoWin = new InfoWindow({ headerDisabled: true, maxWidth: 300 });
    infoWin.addListener("closeclick", () => { iwPid = null; });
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
    const targets = active < 0 ? trip.days.map((_, i) => i) : [active];
    box.innerHTML = `<div class="iw-head"><b>${esc(info.name)}</b><button class="iw-x" data-iw="close" aria-label="닫기">${svg('<path d="M6 6l12 12M18 6 6 18"/>', 14)}</button></div>
      ${info.address ? `<div class="iw-facts">${esc(info.address)}</div>` : ""}
      ${editMode ? `<div class="iw-actions">${targets.map((i) => `<button class="iw-btn primary" data-add="${i}">Day ${i + 1}에 추가</button>`).join("")}</div>` : `<div class="iw-facts">장소를 추가하려면 위의 '편집'을 눌러 주세요</div>`}`;
    iwPid = null;
    box.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-iw='close']")) { infoWin.close(); return; }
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
    meta = { baseUpdatedAt: t.updatedAt || "", dirty: false, skip: "", hash: lastHash };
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
  const sig = (t) => JSON.stringify([t.title, t.days.map((d) => [d.date, d.start, modeOf(d), d.note || "", d.title || "",
    d.places.map((p) => [p.name, p.lat, p.lng, Number(p.stay) || 0, p.fixed || "", p.memo || "", p.rain || "", p.tags || [], p.moveNote || "", !!p.critical, p.tel || "", p.mapcode || "", p.ja?.manual ? [p.ja.name, p.ja.addr] : null, p.tabelog || ""]),
    d.legs.map((l) => [legMode(d, l), hasManual(l) ? Number(l.manualMin) : null])]), t.settings || {}, (t.checklist || []).map((c) => c.text), (t.shop || []).map((x) => x.text), t.done || {}]);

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
    if (rt && base && rt < base) return; // Pages 캐시가 더 옛것
    if (rt === base) { // 저장 시각은 같아도 내용이 바뀌었으면 받기 (이 기기에서 고친 게 없을 때만)
      if (!meta.dirty && meta.hash !== lastHash) { const first = !meta.hash; const n = markChanges(trip, remote); adopt(remote); if (n || !first) toast(n ? `새 일정을 불러왔어요 · 바뀐 곳 ${n}곳 (바뀜 표시)` : "새 일정을 불러왔어요"); }
      return;
    }
    if (!rt) return; // 공유본에 저장 시각이 없으면 비교 불가 → 이 기기 것 유지
    if (!meta.dirty) { const n = markChanges(trip, remote); adopt(remote); toast(n ? `새 일정을 불러왔어요 · 바뀐 곳 ${n}곳 (바뀜 표시)` : "새로 저장된 일정을 불러왔어요"); return; }
    if (meta.skip === rt) return;
    const take = await choose("일정이 새로 저장됐어요",
      "다른 기기에서 일정이 업데이트됐어요. 이 기기에서 고친 내용도 있어요. 어느 쪽을 쓸까요?",
      [{ v: "remote", label: "새 일정 불러오기", primary: true }, { v: "local", label: "이 기기 것 유지" }]);
    if (take === "remote") { const n = markChanges(trip, remote); adopt(remote); toast(n ? `새 일정을 불러왔어요 · 바뀐 곳 ${n}곳` : "새 일정을 불러왔어요"); }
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

  /* ---------- 지금 시각 (일본 시간) ---------- */
  // 테스트용: 주소 뒤에 ?now=2027-02-25T13:00 을 붙이면 그 시각으로 봄
  function nowJST() {
    const q = new URLSearchParams(location.search).get("now");
    if (q && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(q)) return { date: q.slice(0, 10), min: toMin(q.slice(11)) };
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, min: Number(parts.hour) * 60 + Number(parts.minute) };
  }

  const telOf = (p) => p.tel || p.ja?.tel || "";
  const navKindOf = (p) => (telOf(p) ? "tel" : p.mapcode ? "mapcode" : "name");
  function navUrl(p, md = "DRIVE") {
    const u = new URL("https://www.google.com/maps/dir/");
    u.searchParams.set("api", "1");
    u.searchParams.set("destination", `${p.lat},${p.lng}`);
    if (p.placeId) u.searchParams.set("destination_place_id", p.placeId);
    u.searchParams.set("travelmode", { DRIVE: "driving", WALK: "walking", TRANSIT: "transit" }[md] || "driving");
    return u.toString();
  }

  /* ---------- 오늘 · 다음 목적지 ---------- */
  function renderToday(day, sch) {
    const now = nowJST();
    if (day.date !== now.date || !day.places.length) return "";
    const m = now.min;
    const i = day.places.findIndex((_, k) => sch[k].depart > m);
    if (i < 0) return `<div class="today done"><div class="td-now">오늘 일정이 모두 끝났어요. 푹 쉬세요.</div></div>`;
    // 첫 장소(숙소 등)에서 출발 전이면 '지금 그곳'으로 보고 다음 장소를 안내
    const cur = sch[i].arrive <= m || (i === 0 && day.places.length > 1) ? day.places[i] : null;
    const ni = cur ? i + 1 : i;
    const next = day.places[ni];
    let html = `<div class="today">`;
    const bb = babyNow(m);
    if (bb) html += `<div class="td-baby"><span>아기</span>${bb}</div>`;
    if (cur) html += `<div class="td-now">지금 ${esc(cur.name)} · ${fmtClock(sch[i].depart)}${sch[i].arrive > m ? " 출발" : "까지"}</div>`;
    if (next) {
      const md = ni > 0 ? legMode(day, day.legs[ni - 1]) : "DRIVE";
      const mins = ni > 0 ? legMin(day, day.legs[ni - 1]) : 0;
      html += `<div class="td-next" data-open="${next.id}">${esc(next.name)}</div>
        <div class="td-sub"><b>${fmtClock(sch[ni].arrive)}</b> 도착${ni > 0 && mins ? ` · ${MODES[md].go} ${fmtDur(mins)}` : ""}${ni > 0 ? ` · ${fmtClock(sch[ni - 1].depart)} 출발` : ""}</div>
        <div class="td-actions">
          <a class="btn primary" href="${navUrl(next, md)}" target="_blank" rel="noopener">${IC.nav}길안내</a>
          <button class="btn tint" data-nav="${next.id}" data-kind="${navKindOf(next)}">내비 정보</button>
        </div>`;
    } else html += `<div class="td-sub">오늘의 마지막 장소예요.</div>`;
    const crit = day.places.map((p, k) => ({ p, k })).find(({ p }) => p.critical && p.fixed && toMin(p.fixed) > m);
    if (crit) {
      const late = sch[crit.k].late;
      html += `<div class="td-crit">${esc(crit.p.name)} <b>${esc(crit.p.fixed)}</b>까지 ${fmtDur(toMin(crit.p.fixed) - m)} 남음${late > 0 ? ` · <b>지금대로면 ${fmtDur(late)} 늦어요</b>` : ""}</div>`;
    }
    return html + `</div>`;
  }

  /* ---------- 영업시간 (구글 정보) ---------- */
  // p.hours: [[열린요일, 열린분, 닫는요일, 닫는분], ...]  (요일 0=일, 닫는요일 null=24시간)
  function hoursFor(day, p) {
    if (!Array.isArray(p.hours) || !p.hours.length || !day.date) return null;
    const wd = new Date(day.date + "T00:00").getDay();
    const out = [];
    for (const [od, om, cd, cm] of p.hours) {
      if (cd == null) return "24h";
      if (od !== wd) continue;
      let close = ((cd - od + 7) % 7) * 1440 + cm;
      if (close <= om) close += 1440;
      out.push([om, close]);
    }
    return out;
  }
  function hoursText(day, p) {
    const h = hoursFor(day, p);
    if (!h) return "";
    if (h === "24h") return "24시간 영업";
    return h.length ? h.map(([a, b]) => `${fmtClock(a)}–${fmtClock(b)}`).join(", ") : "쉬는 날 (구글 기준)";
  }
  function hoursIssue(day, p, s) {
    const h = hoursFor(day, p);
    if (!h || h === "24h") return null;
    if (!h.length) return { text: "이날은 쉬는 날일 수 있어요" };
    const txt = h.map(([a, b]) => `${fmtClock(a)}–${fmtClock(b)}`).join(", ");
    const inside = h.find(([a, b]) => s.arrive >= a && s.arrive < b);
    if (!inside) return { text: `도착(${fmtClock(s.arrive)}) 때 문을 안 열었을 수 있어요 · 영업 ${txt}` };
    if ((Number(p.stay) || 0) > 0 && s.depart > inside[1] + 5) return { text: `영업이 ${fmtClock(inside[1])}에 끝나요 (일정은 ${fmtClock(s.depart)}까지)` };
    return null;
  }

  /* ---------- 아기 낮잠 ---------- */
  function napOf() {
    const n = trip.settings?.nap;
    const a = toMin(n?.start), b = toMin(n?.end);
    return a != null && b != null && b > a ? [a, b] : null;
  }
  // 아기 하루 일과: settings.baby = "07:00 기상\n12:30 낮잠 …"
  function babyRoutine() {
    return String(trip.settings?.baby || "").split("\n").map((l) => l.trim().match(/^(\d{1,2}:\d{2})\s+(.+)$/)).filter(Boolean)
      .map((m) => ({ t: toMin(m[1].padStart(5, "0")), label: m[2] })).filter((x) => x.t != null).sort((a, b) => a.t - b.t);
  }
  function babyNow(m) {
    const n = napOf(), r = babyRoutine();
    if (n && m >= n[0] && m < n[1]) return `낮잠 중 · ${fmtClock(n[1])}쯤 깨요`;
    const next = r.find((x) => x.t > m);
    if (!next) return r.length ? `자는 시간이에요 · 내일 ${fmtClock(r[0].t)} ${esc(r[0].label)}` : "";
    return `다음은 <b>${fmtClock(next.t)} ${esc(next.label)}</b> · ${fmtDur(next.t - m)} 뒤`;
  }
  const napMins = (x, y) => { const n = napOf(); return n && y > x ? Math.max(0, Math.min(y, n[1]) - Math.max(x, n[0])) : 0; };
  // 장소에 머무는 동안 낮잠과 20분 이상 겹칠 때만 (숙소에서 자는 건 정상)
  const napFlag = (p, s) => !isLodge(p) && napMins(s.arrive, s.depart) >= 20;
  function napOverlap(x, y) {
    const n = napOf();
    return !!n && y > x && x < n[1] && y > n[0];
  }

  /* ---------- 날씨 (Open-Meteo, 출발 16일 전부터) ---------- */
  let weather = null;
  const weatherOf = (date) => weather?.[date] || null;
  const wIcon = (c) => (c === 0 ? "☀️" : c <= 2 ? "🌤" : c === 3 ? "☁️" : c <= 48 ? "🌫" : c <= 57 ? "🌦" : c <= 67 ? "🌧" : c <= 77 ? "🌨" : c <= 82 ? "🌦" : "⛈");
  const WNAME = (c) => (c === 0 ? "맑음" : c <= 2 ? "구름 조금" : c === 3 ? "흐림" : c <= 48 ? "안개" : c <= 57 ? "이슬비" : c <= 67 ? "비" : c <= 77 ? "눈" : c <= 82 ? "소나기" : "뇌우");
  // 일자 화면 맨 위 날씨: 당일=실시간, 그 전=예보
  function weatherCard(day) {
    const nd = nowJST().date;
    if (!day.date || day.date < nd) return "";
    if (day.date === nd) {
      const c = curWx;
      if (!c) { loadCurrent(day); return `<div class="wx-card"><div class="wx-main"><span class="wx-k">실시간 날씨</span><span class="muted">불러오는 중…</span></div></div>`; }
      if (Date.now() - c.at > 10 * 60e3) loadCurrent(day);
      const f = weatherOf(day.date);
      const hrs = c.hours.slice(0, 4).map((h) => `<span><small>${h.t}시</small>${wIcon(h.code)}<b>${Math.round(h.temp)}°</b>${h.rain >= 30 ? `<em>${h.rain}%</em>` : ""}</span>`).join("");
      return `<div class="wx-card live">
        <div class="wx-main"><span class="wx-k">실시간 · ${esc(c.where)}</span>
          <span class="wx-now"><span class="wx-ic">${wIcon(c.code)}</span><b>${Math.round(c.temp)}°</b> ${WNAME(c.code)}</span>
          <span class="wx-meta">체감 ${Math.round(c.feel)}° · 바람 ${c.wind.toFixed(1)}m/s${c.precip > 0 ? ` · 지금 비 ${c.precip}mm` : ""}${f ? ` · 최고 ${Math.round(f.max)}° 최저 ${Math.round(f.min)}°` : ""}</span></div>
        ${hrs ? `<div class="wx-hours">${hrs}</div>` : ""}
        <div class="wx-foot">${c.timeText} 기준 · 10분마다 갱신</div>
      </div>`;
    }
    const w = weatherOf(day.date);
    const days = Math.round((new Date(day.date + "T00:00") - new Date(nd + "T00:00")) / 86400000);
    if (!w) return days > 15 ? `<div class="wx-card"><div class="wx-main"><span class="wx-k">예보</span><span class="muted">출발 2주 전부터 날씨 예보가 보여요</span></div></div>` : "";
    const rainy = (w.rain ?? 0) >= 50;
    return `<div class="wx-card">
      <div class="wx-main"><span class="wx-k">예보 · ${days === 1 ? "내일" : `${days}일 뒤`}</span>
        <span class="wx-now"><span class="wx-ic">${wIcon(w.code)}</span><b>${Math.round(w.max)}°</b><span class="muted">/ ${Math.round(w.min)}°</span> ${WNAME(w.code)}</span>
        <span class="wx-meta">비 올 확률 ${w.rain ?? "-"}%</span></div>
      ${rainy ? `<div class="wx-alert">비 예보가 있어요. ${rainCount(day) ? "아래 '비 오면 어디로?'를 눌러 보세요." : "야외 일정이 거의 없는 날이에요."}</div>` : ""}
    </div>`;
  }
  let curWx = null, curWxLoading = false;
  async function loadCurrent(day) {
    if (curWxLoading || !navigator.onLine) return;
    // 지금 있는 곳(또는 다음 장소) 기준
    let p = day.places[0];
    if (day.places.length) {
      const sch = schedule(day), m = nowJST().min;
      const k = day.places.findIndex((_, i) => sch[i].depart > m);
      p = day.places[k < 0 ? day.places.length - 1 : k];
    }
    if (!p) return;
    curWxLoading = true;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lng.toFixed(3)}&current=temperature_2m,apparent_temperature,weather_code,precipitation,wind_speed_10m&hourly=temperature_2m,weather_code,precipitation_probability&forecast_hours=5&wind_speed_unit=ms&timezone=Asia%2FTokyo`);
      if (!r.ok) throw new Error();
      const j = await r.json(), c = j.current || {};
      const hours = (j.hourly?.time || []).slice(1, 5).map((t, i) => ({ t: Number(t.slice(11, 13)), temp: j.hourly.temperature_2m[i + 1], code: j.hourly.weather_code[i + 1], rain: j.hourly.precipitation_probability?.[i + 1] ?? 0 }));
      curWx = { at: Date.now(), where: `${p.name.replace(/\s*\(.*\)$/, "")} 부근`, temp: c.temperature_2m, feel: c.apparent_temperature, code: c.weather_code, precip: c.precipitation || 0, wind: c.wind_speed_10m || 0, timeText: (c.time || "").slice(11, 16), hours };
    } catch { curWx = curWx || null; }
    curWxLoading = false;
    if (curWx && active >= 0) renderDayHead(curDay());
  }
  function weatherText(date, short = false) {
    const w = weatherOf(date);
    if (w) return `${wIcon(w.code)} ${Math.round(w.max)}°/${Math.round(w.min)}°${w.rain != null ? ` · 비 ${w.rain}%` : ""}`;
    if (short || !date) return "";
    const now = nowJST().date;
    if (date > now && (new Date(date + "T00:00") - new Date(now + "T00:00")) / 86400000 > 15) return `<span class="muted">날씨는 출발 2주 전부터 보여요</span>`;
    return "";
  }
  async function loadWeather() {
    const now = nowJST().date, end = addDays(now, 15);
    const dates = trip.days.map((d) => d.date).filter((d) => d && d >= now && d <= end).sort();
    if (!dates.length) return;
    try {
      const c = JSON.parse(safeGet(WEATHER_STORE));
      if (c && Date.now() - c.at < 3 * 3600e3 && dates.every((d) => c.data[d])) { weather = c.data; render(); return; }
    } catch { /* 무시 */ }
    const pts = trip.days.flatMap((d) => d.places);
    if (!pts.length) return;
    const lat = pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng = pts.reduce((a, p) => a + p.lng, 0) / pts.length;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTokyo&start_date=${dates[0]}&end_date=${dates[dates.length - 1]}`);
      if (!r.ok) return;
      const j = await r.json();
      const data = {};
      (j.daily?.time || []).forEach((d, i) => {
        data[d] = { code: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max?.[i] ?? null };
      });
      weather = data;
      safeSet(WEATHER_STORE, JSON.stringify({ at: Date.now(), data }));
      render();
    } catch { /* 오프라인 등 */ }
  }

  /* ---------- 새로 바뀐 곳 표시 ---------- */
  const placeSig = (p) => JSON.stringify([p.name, ll5(p), Number(p.stay) || 0, p.fixed || "", p.memo || "", p.rain || "", !!p.critical]);
  function loadChanged() {
    try { const c = JSON.parse(safeGet(CHANGED_STORE)); if (c && Date.now() - c.at < 3 * 86400e3) return c; } catch { /* 무시 */ }
    return { ids: [], at: 0 };
  }
  let changedSet = new Set(loadChanged().ids);
  const isChanged = (id) => changedSet.has(id);
  const hasChanged = (d) => d.places.some((p) => changedSet.has(p.id));
  function markChanges(oldTrip, newTrip) {
    const old = new Map(oldTrip.days.flatMap((d) => d.places).map((p) => [p.id, placeSig(p)]));
    const ids = newTrip.days.flatMap((d) => d.places).filter((p) => old.get(p.id) !== placeSig(p)).map((p) => p.id);
    changedSet = new Set(ids);
    safeSet(CHANGED_STORE, ids.length ? JSON.stringify({ ids, at: Date.now() }) : null);
    return ids.length;
  }
  function clearChanged(id) {
    if (!changedSet.delete(id)) return;
    safeSet(CHANGED_STORE, JSON.stringify({ ids: [...changedSet], at: loadChanged().at || Date.now() }));
  }

  /* ---------- 준비물 ---------- */
  const DEFAULT_CHECK = ["여권 (가족 모두)", "운전면허증 + 국제운전면허증", "렌터카·숙소 예약 확인서", "카시트 예약 확인", "엔화 현금 · 카드",
    "돼지코 (일본 콘센트 변환 플러그)", "충전기 · 보조배터리", "기저귀 · 물티슈", "분유 · 젖병 · 이유식", "아기 상비약 (해열제 등)",
    "아기띠 · 유모차", "아기 여벌 옷 · 겉옷", "우산 · 우비", "선크림", "여행자 보험"];
  const loadChecks = () => { try { return JSON.parse(safeGet(CHECKS_STORE)) || {}; } catch { return {}; } };
  /* ---------- 가족 공유 체크 (예약 완료 · 쇼핑) ---------- */
  const isDone = (k) => !!trip.done?.[k];
  const moveTags = (p) => (p.tags || []).filter((t) => MOVE.includes(t));
  const shopAt = (pid) => (trip.shop || []).filter((x) => x.at === pid);
  let shareTimer = 0;
  function sharedChanged() {
    save(true);
    renderSync();
    clearTimeout(shareTimer);
    if (getToken()) shareTimer = setTimeout(() => saveForAll(), 1500);
    else toast("이 폰에 체크했어요. 가족과 공유하려면 '더보기 → 저장 권한 설정'이 필요해요");
  }
  function setDone(k, on) {
    trip.done ||= {};
    if (on) trip.done[k] = new Date().toISOString().slice(0, 10); else delete trip.done[k];
    sharedChanged();
    render();
  }
  const yen = (n) => (n ? `${Number(n).toLocaleString("ko-KR")}엔` : "");
  function guideHtml(p) {
    const g = p.guide || {}, sh = shopAt(p.id);
    const out = [];
    if (moveTags(p).length || p.moveNote) out.push(`<div class="pv-sec"><div class="pv-label">쭈니 이동</div><div class="p-move">${moveTags(p).map((t) => `<span class="mv mv-${t}">${TAGS[t]}</span>`).join("")}</div>${p.moveNote ? `<p class="pv-memo">${esc(p.moveNote)}</p>` : ""}</div>`);
    if (p.rsvNote || p.tags?.includes("rsv")) { const k = "rsv:" + p.id; out.push(`<div class="pv-sec"><div class="pv-label">예약</div>
      <label class="pv-done"><input type="checkbox" data-done="${k}" ${isDone(k) ? "checked" : ""}> 예약 완료 <small>가족 모두에게 보여요</small></label>
      ${p.rsvNote ? `<p class="pv-memo">${esc(p.rsvNote)}</p>` : ""}</div>`); }
    if (g.order?.length) out.push(`<div class="pv-sec"><div class="pv-label">🍴 꼭 시킬 메뉴 <small>일본어를 누르면 크게 보여요</small></div><ul class="pv-list">${g.order.map((o) => `<li><b>${esc(o.item)}</b>${o.price ? ` · ${yen(o.price)}` : ""}${o.ja ? `<button class="pv-jamini" data-bigtext="${esc(o.ja)}" lang="ja">${esc(o.ja)}</button>` : ""}${o.why ? `<small>${esc(o.why)}</small>` : ""}</li>`).join("")}</ul></div>`);
    if (g.photo?.length) out.push(`<div class="pv-sec"><div class="pv-label">📸 사진 명소</div><ul class="pv-list">${g.photo.map((x) => `<li><b>${esc(x.spot)}</b>${x.stroller === true ? " · 유모차 ○" : x.stroller === false ? " · 유모차 ×" : ""}${x.when || x.tip ? `<small>${esc([x.when, x.tip].filter(Boolean).join(" · "))}</small>` : ""}</li>`).join("")}</ul></div>`);
    if (g.tip) out.push(`<div class="pv-sec"><div class="pv-label">💡 알아 둘 것</div><p class="pv-memo">${esc(g.tip)}</p></div>`);
    if (sh.length) out.push(`<div class="pv-sec"><div class="pv-label">🛍 여기서 살 것 <small>체크는 가족 모두에게 보여요</small></div>${shopList(sh)}</div>`);
    if (g.src?.length && (g.order || g.photo)) out.push(`<p class="pv-src">출처 ${g.src.map((u, k) => `<a href="${esc(u)}" target="_blank" rel="noopener">${k ? k + 1 : "구글 리뷰"}</a>`).join(" · ")} · 2026년 12월 조사</p>`);
    return out.join("");
  }
  const shopList = (items, withPlace = false) => `<ul class="ck-list shop-list">${items.map((x) => { const k = "buy:" + x.id; const f = x.at && findPlace(x.at); return `<li class="${isDone(k) ? "done" : ""}"><label><input type="checkbox" data-done="${k}" ${isDone(k) ? "checked" : ""}><span>${esc(x.text)}${x.price ? ` · ${yen(x.price)}` : ""}<small>${esc([x.who ? x.who + "용" : "", withPlace ? (f ? `Day ${trip.days.indexOf(f.day) + 1} ${f.p.name}` : x.where || "") : "", x.note || ""].filter(Boolean).join(" · "))}</small></span></label></li>`; }).join("")}</ul>`;
  function shopHtml() {
    const all = trip.shop || [];
    if (!all.length) return "";
    const pos = (x) => { const f = x.at && findPlace(x.at); return f ? trip.days.indexOf(f.day) * 100 + f.day.places.indexOf(f.p) : 9999; };
    const items = [...all].sort((a, b) => pos(a) - pos(b));
    const n = Number(trip.settings?.giftN) || 0;
    const calc = n ? `<p class="gift-calc">친스코(24봉)라면 <b>${Math.ceil(n / 24)}상자 · ${yen(Math.ceil(n / 24) * 1512)}</b> (1인 1봉${n % 24 ? `, ${24 - (n % 24)}봉 남음` : ""}) · 블랙썬더(20개)라면 <b>${Math.ceil(n / 20)}상자 · ${yen(Math.ceil(n / 20) * 1490)}</b></p>` : `<p class="pv-muted">인원을 넣으면 몇 상자 필요한지 계산해요.</p>`;
    return `<p class="pv-muted ck-note">일정 순서대로예요. 체크는 가족 모두에게 보여요. 가격은 2026년 12월 인터넷 기준이고 매장 가격은 미확인이에요.</p>
      <div class="gift-box"><label>할머니 나눔 과자 인원 <input type="number" id="giftN" min="0" max="200" inputmode="numeric" value="${n || ""}" placeholder="예: 24">명</label>${calc}</div>
      ${shopList(items, true)}`;
  }
  let ckTab = "rsv";
  function renderChecklist() {
    $("#dayHead").innerHTML = "";
    const list = trip.checklist || [];
    const c = loadChecks();
    const done = list.filter((it) => c[it.id]).length;
    $("#daySummary").innerHTML = syncNote();
    const rsv = [];
    trip.days.forEach((d, di) => { const sc = schedule(d); d.places.forEach((p, k) => { if (p.tags?.includes("rsv")) rsv.push({ d, di, p, t: sc[k].arrive }); }); });
    const rsvLeft = rsv.filter((x) => !isDone("rsv:" + x.p.id)).length;
    const shopLeft = (trip.shop || []).filter((x) => !isDone("buy:" + x.id)).length;
    const seg = [["rsv", "예약", rsvLeft], ["shop", "쇼핑", shopLeft], ["pack", "준비물", list.length - done]];
    const packRow = (it) => `<li class="${c[it.id] ? "done" : ""}"><label><input type="checkbox" data-chk="${it.id}" ${c[it.id] ? "checked" : ""}><span>${esc(it.text)}</span></label>${editMode ? `<button class="mini" data-act="chk-del" data-id="${it.id}" aria-label="삭제">✕</button>` : ""}</li>`;
    const groups = [...new Set(list.map((it) => it.g || "기타"))];
    const panes = {
      rsv: `<p class="pv-muted ck-note">아기의자·좌식 자리도 같이 물어보세요. 체크는 가족 모두에게 보여요.</p>
        ${rsv.length ? `<ul class="rsv-list">${rsv.map(({ d, di, p, t }) => { const tel = telOf(p); const k = "rsv:" + p.id; return `<li class="${isDone(k) ? "done" : ""}"><label class="rsv-chk" title="예약 완료"><input type="checkbox" data-done="${k}" ${isDone(k) ? "checked" : ""} aria-label="${esc(p.name)} 예약 완료"></label><button class="rsv-name" data-goto="${di}" data-pid="${p.id}"><small>Day ${di + 1} · ${esc(fmtDate(d.date))} ${fmtClock(t)}</small>${esc(p.name)}${p.rsvNote ? `<em>${esc(p.rsvNote)}</em>` : ""}</button>${tel ? `<a class="btn spk" href="tel:${esc(tel.replace(/[^\d+]/g, ""))}" aria-label="전화 걸기">${IC.phone}</a>` : ""}</li>`; }).join("")}</ul>` : `<p class="empty">예약할 곳이 없어요.</p>`}`,
      shop: shopHtml() || `<p class="empty">쇼핑 목록이 없어요.</p>`,
      pack: `<p class="pv-muted ck-note">체크는 이 폰에만 저장돼요 (각자 챙기기).</p>
        ${list.length ? groups.map((g) => `${groups.length > 1 ? `<div class="sec-h">${esc(g)}</div>` : ""}<ul class="ck-list">${list.filter((it) => (it.g || "기타") === g).map(packRow).join("")}</ul>`).join("") : `<p class="empty">아직 준비물 목록이 없어요.${editMode ? "" : "<br>오른쪽 위 '편집'에서 만들 수 있어요."}</p>`}
        ${editMode ? `<div class="ck-add"><input id="ckInput" placeholder="준비물 추가 (예: 아기 수영복)" enterkeyhint="done" autocomplete="off"><button class="btn primary" data-act="chk-add">추가</button></div>
          ${list.length ? "" : `<button class="btn" data-act="chk-seed">아기 동반 기본 목록 넣기</button>`}` : ""}`,
    };
    $("#places").innerHTML = `<li class="checklist">
      <div class="ck-seg" role="tablist">${seg.map(([k, name, left]) => `<button role="tab" aria-selected="${ckTab === k}" class="${ckTab === k ? "on" : ""}" data-act="ck-tab" data-k="${k}">${name}<small>${left ? `${left}개 남음` : "완료"}</small></button>`).join("")}</div>
      ${panes[ckTab]}</li>`;
    const inp = $("#ckInput");
    if (inp) inp.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) checklistAction("chk-add"); };
  }
  function checklistAction(act, t) {
    trip.checklist ||= [];
    if (act === "chk-add") {
      const v = $("#ckInput")?.value.trim();
      if (!v) return;
      trip.checklist.push({ id: uid(), text: v });
    } else if (act === "chk-del") {
      trip.checklist = trip.checklist.filter((x) => x.id !== t.dataset.id);
    } else if (act === "chk-seed") {
      trip.checklist.push(...DEFAULT_CHECK.map((text) => ({ id: uid(), text })));
    } else return;
    save(true);
    renderSync();
    renderChecklist();
    if (act === "chk-add") $("#ckInput")?.focus();
  }

  /* ---------- 가족 설정 · 홈 화면 추가 안내 ---------- */
  function openSettings() {
    const n = trip.settings?.nap || {};
    dlg.dataset.sticky = "1";
    openDialog(`<h2>가족 설정</h2>
      <div class="pe-form">
        <div class="pe-field"><span>아기 낮잠 시간 <small>(비우면 표시 안 함)</small></span>
          <div class="pe-row"><input type="time" id="napS" value="${esc(n.start || "")}"><span>~</span><input type="time" id="napE" value="${esc(n.end || "")}"></div>
          <small>이 시간에 차로 이동하면 '낮잠과 겹쳐요', 식당 등에 20분 넘게 머무르면 '낮잠 시간'으로 표시해요.</small></div>
        <label class="pe-field"><span>아기 하루 일과 <small>(한 줄에 '시간 할 일')</small></span>
          <textarea id="babyR" rows="8" placeholder="07:00 기상&#10;12:30 낮잠&#10;20:00 밤잠">${esc(trip.settings?.baby || "")}</textarea>
          <small>오늘 화면에 '다음은 15:00 간식'처럼 보여 주고, 일정 목록에 간식·밤잠 시간을 회색으로 표시해요.</small></label>
        <label class="pe-field pe-check"><span><input type="checkbox" id="appLk" ${appLinksOn() ? "checked" : ""}> 구글맵·타베로그 링크를 앱으로 열기 <small>(이 폰에만 적용)</small></span>
          <small>휴대폰에서 '길안내·구글맵'은 구글맵 앱, 타베로그 '메뉴·후기·가게 정보'는 한국어 타베로그 앱(Tabelog - 일본 현지 맛집 찾기)으로 열려요. 앱이 없으면 웹(타베로그는 한국어판)으로 열려요. 끄면 항상 웹으로 열어요.</small></label>
      </div>
      <div class="dlg-actions dlg-sticky"><button class="btn" data-close>취소</button><button class="btn primary" data-setsave>저장</button></div>`);
    dlg.onclick = (e) => {
      if (!e.target.closest("[data-setsave]")) return;
      const a = $("#napS").value, b = $("#napE").value;
      trip.settings ||= {};
      if (a && b && toMin(b) > toMin(a)) trip.settings.nap = { start: a, end: b };
      else if (!a && !b) delete trip.settings.nap;
      else { toast("낮잠 시작·끝 시간을 확인해 주세요"); return; }
      const br = $("#babyR").value.trim();
      if (br) trip.settings.baby = br; else delete trip.settings.baby;
      if ($("#appLk").checked) localStorage.removeItem("appLinks"); else localStorage.setItem("appLinks", "off");
      closeDialog();
      changed(curDay());
      toast("설정을 저장했어요");
    };
  }
  /* ---------- 긴급 카드 (오프라인에서도 보임) ---------- */
  // 2026년 12월 확인. 병원 야간 소아 진료는 바뀔 수 있어서 화면에서도 '먼저 전화'라고 안내해요
  const SOS_CALLS = [
    ["119", "119", "구급차 · 불", "일본어로 '큐-큐-데스(救急です)'"],
    ["0570-050-235", "0570050235", "아플 때 한국어 상담", "외국인 관광객용 · 24시간. 증상을 듣고 갈 병원을 안내해요"],
    ["110", "110", "경찰", "사고 · 분실 · 도난"],
    ["#8000", "0988885230", "아이 증상 상담 (일본어)", "평일 19시~다음 날 8시, 토·일·공휴일 24시간. 누르면 일반 번호 098-888-5230으로 걸려요"],
    ["050-3816-2787", "05038162787", "일본 관광 핫라인 (한국어)", "JNTO · 24시간"],
    ["+82-2-3210-0404", "+82232100404", "한국 영사안전콜센터", "여권 분실 · 큰 사고 · 24시간"],
  ];
  const HOSP = [
    { area: "모토부 (북부)", until: "2027-02-25", list: [{ n: "현립 북부병원", ja: "沖縄県立北部病院", ad: "沖縄県名護市大中2-12-3", tel: "0980-52-2719", note: "야간 소아 진료는 미확인이라 먼저 전화하세요" }] },
    { area: "차탄 (중부)", until: "2027-02-28", list: [{ n: "현립 중부병원", ja: "沖縄県立中部病院", ad: "沖縄県うるま市宮里281", tel: "098-973-4111", note: "야간 소아 진료는 미확인이라 먼저 전화하세요" }] },
    { area: "나하 (남부)", until: "", list: [
      { n: "남부의료센터 · 어린이의료센터", ja: "沖縄県立南部医療センター・こども医療センター", ad: "沖縄県島尻郡南風原町字新川118-1", tel: "098-888-0123", note: "월·화·목·토 당번 (평일 17시~다음 날 8:30, 토요일은 종일)", days: [1, 2, 4, 6] },
      { n: "나하 시립병원", ja: "那覇市立病院", ad: "沖縄県那覇市古島2-31-1", tel: "098-884-5111", note: "수·금·일 당번 (평일 17시~다음 날 8:30, 일요일은 종일)", days: [3, 5, 0] }] },
  ];
  const SOS_SAY = [
    ["구급차를 불러 주세요.", "救急車を呼んでください。"],
    ["1살 9개월 아기예요.", "1歳9か月の子どもです。"],
    ["열이 나요.", "熱があります。"],
    ["경련을 했어요.", "けいれんを起こしました。"],
    ["숨쉬기 힘들어해요.", "息が苦しそうです。"],
    ["토하고 설사를 해요.", "吐いて、下痢をしています。"],
    ["머리를 부딪혔어요.", "頭を打ちました。"],
    ["먹고 나서 두드러기가 났어요.", "食べたあとに、じんましんが出ました。"],
    ["지금 소아과 진료가 되나요?", "今、小児科を受診できますか？"],
    ["한국어 통역이 필요해요.", "韓国語の通訳をお願いします。"],
  ];
  function sosArea(date) { const i = HOSP.findIndex((h) => h.until && date <= h.until); return i < 0 ? HOSP.length - 1 : i; }
  function openSos(area = null, say = -1) {
    const now = nowJST();
    const ai = area ?? sosArea(now.date);
    const wd = new Date((now.min < 510 ? addDays(now.date, -1) : now.date) + "T00:00").getDay(); // 새벽은 전날 당번
    const day = trip.days.find((d) => d.date === now.date) || trip.days[0];
    const lodges = [];
    trip.days.forEach((d) => d.places.forEach((p) => { if (isLodge(p) && !lodges.some((x) => x.name === p.name)) lodges.push(p); }));
    const mine = lodges[ai] || day.places.find(isLodge);
    const big = SOS_SAY[say];
    dlg.dataset.sticky = "";
    openDialog(`<h2>긴급 카드</h2>
      <div class="sos-calls">${SOS_CALLS.map(([n, tel, name, note], k) => `<a class="sos-call ${k === 0 ? "red" : ""}" href="tel:${tel}"><b>${n}</b><span>${name}<small>${note}</small></span>${IC.phone}</a>`).join("")}</div>
      <p class="sos-warn">데이터 전용 eSIM은 전화가 안 돼요. 0570 번호는 로밍폰에서 안 걸릴 수 있어요. 안 되면 숙소나 가게 전화를 빌리세요.</p>
      <div class="pv-sec"><div class="pv-label">가까운 병원 <small>가기 전에 꼭 전화</small></div>
        <div class="ck-seg">${HOSP.map((h, k) => `<button class="${k === ai ? "on" : ""}" data-area="${k}">${h.area.replace(/ \(.+/, "")}</button>`).join("")}</div>
        ${HOSP[ai].list.map((h) => `<div class="sos-hosp"><b>${h.n}</b>${h.days?.includes(wd) ? `<span class="now-label">오늘 당번</span>` : ""}
          <button class="pv-jamini" lang="ja" data-bigja="${esc(h.ja + " " + h.ad)}">${esc(h.ja)}<br>${esc(h.ad)}</button><small>${h.note}</small>
          <div class="td-actions"><a class="btn tint" href="tel:${h.tel.replace(/-/g, "")}">${IC.phone}${h.tel}</a><a class="btn primary" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(h.ja)}&travelmode=driving" target="_blank" rel="noopener">${IC.nav}길안내</a></div></div>`).join("")}</div>
      ${mine?.ja?.addr ? `<div class="pv-sec"><div class="pv-label">우리 숙소 주소 <small>구급대원·기사에게 보여 주세요</small></div><button class="pv-jamini sos-addr" lang="ja" data-bigja="${esc(mine.ja.addr)}">${esc(mine.ja.addr)}</button><p class="pv-muted">${esc(mine.name)}</p></div>` : ""}
      <div class="pv-sec" id="sosSay"><div class="pv-label">증상 말하기 <small>누르면 크게 보여요</small></div>
        ${big ? `<div class="ja-big" lang="ja">${esc(big[1])}</div><button class="btn primary ja-speak" data-say="${esc(big[1])}">${IC.speak}일본어로 읽어주기</button>` : ""}
        <div class="phr-list">${SOS_SAY.map(([ko, ja], k) => `<div class="pv-ja-row"><button class="pv-ja ${k === say ? "on" : ""}" data-sosay="${k}"><small>${esc(ko)}</small><span lang="ja">${esc(ja)}</span></button><button class="btn spk" data-say="${esc(ja)}" aria-label="일본어로 읽기">${IC.speak}</button></div>`).join("")}</div></div>
      <p class="pv-src">2026년 12월 확인. 출처 <a href="https://www.pref.okinawa.jp/shigoto/kankotokusan/1011671/1011672/1011677.html" target="_blank" rel="noopener">오키나와현 의료 상담</a> · <a href="https://www.pref.okinawa.jp/iryokenko/iryo/1005227/1030038.html" target="_blank" rel="noopener">#8000</a> · <a href="https://ryukyushimpo.jp/national/entry-5178902.html" target="_blank" rel="noopener">나하 소아 당번</a> · <a href="https://www.japan.travel/ko/plan/hotline/" target="_blank" rel="noopener">JNTO</a> · <a href="https://overseas.mofa.go.kr/jp-fukuoka-ko/brd/m_29790/index.do" target="_blank" rel="noopener">외교부</a></p>
      <div class="dlg-actions dlg-sticky"><span class="spacer"></span><button class="btn" data-close>닫기</button></div>`);
    if (big) dlg.querySelector("#sosSay").scrollIntoView(); else if (area == null) dlg.querySelector(".dlg-body").scrollTop = 0;
    dlg.onclick = (e) => {
      const ar = e.target.closest("[data-area]"), sy = e.target.closest("[data-sosay]"), bj = e.target.closest("[data-bigja]");
      if (ar) { const b = dlg.querySelector(".dlg-body"), y = b.scrollTop, y2 = dlg.scrollTop; openSos(Number(ar.dataset.area)); dlg.querySelector(".dlg-body").scrollTop = y; dlg.scrollTop = y2; }
      else if (sy) openSos(ai, Number(sy.dataset.sosay));
      else if (bj) {
        openDialog(`<div class="ja-big" lang="ja">${esc(bj.dataset.bigja)}</div><button class="btn primary ja-speak" data-say="${esc(bj.dataset.bigja)}">${IC.speak}일본어로 읽어주기</button>
          <div class="dlg-actions"><span class="spacer"></span><button class="btn" data-sosback>긴급 카드로</button><button class="btn" data-close>닫기</button></div>`);
        dlg.onclick = (ev) => { if (ev.target.closest("[data-sosback]")) openSos(ai); };
      }
    };
  }
  function openAdmin() {
    dlg.dataset.sticky = "";
    openDialog(`<h2>일정 관리</h2><p class="pv-muted">여행 중에는 쓸 일이 거의 없어요.</p>
      <div class="adm">
        <button data-menu="token">저장 권한 설정</button>
        <button data-menu="export">일정 파일로 저장 (.json)</button>
        <button data-menu="import">일정 파일 불러오기</button>
        <button data-menu="bundled">공유된 기본 일정으로 되돌리기</button>
        <button data-menu="key">Google API 키 변경</button>
      </div>
      <div class="adm danger-zone">
        <button data-menu="sample">예시 일정으로 바꾸기</button>
        <button data-menu="reset">모든 일정 지우기</button>
      </div>
      <div class="dlg-actions"><span class="spacer"></span><button class="btn" data-close>닫기</button></div>`);
  }
  const PHRASES = [
    ["아기 의자 있나요?", "子供用の椅子はありますか？"],
    ["좌식(신발 벗는) 자리 되나요?", "座敷の席は空いていますか？"],
    ["예약했어요. 이름은 ○○예요.", "予約しています。名前は○○です。"],
    ["아기랑 같이 왔어요. 괜찮을까요?", "赤ちゃん連れですが、大丈夫ですか？"],
    ["앞접시랑 아이용 숟가락 주세요.", "取り皿と子供用のスプーンをください。"],
    ["맵지 않게 해 주세요.", "辛くしないでください。"],
    ["추천 메뉴가 뭐예요?", "おすすめは何ですか？"],
    ["생맥주 두 잔 주세요.", "生ビールを二つください。"],
    ["라스트 오더는 몇 시예요?", "ラストオーダーは何時ですか？"],
    ["기저귀 갈 곳이 있나요?", "おむつを替える場所はありますか？"],
    ["화장실이 어디예요?", "トイレはどこですか？"],
    ["계산해 주세요.", "お会計をお願いします。"],
    ["카드 되나요?", "カードは使えますか？"],
    ["면세 되나요? (여권 있어요)", "免税できますか？パスポートあります。"],
    ["선물용으로 포장해 주세요.", "プレゼント用に包んでください。"],
    ["나눠 줄 봉투를 몇 장 더 주세요.", "配る用の小袋を何枚かください。"],
    ["이거 하나씩 개별 포장이에요?", "これは個包装ですか？"],
    ["이거 10개 주세요.", "これを10個ください。"],
    ["90cm 사이즈 있나요?", "90センチのサイズはありますか？"],
  ];
  function openPhrases(sel = -1) {
    dlg.dataset.sticky = "";
    const big = PHRASES[sel];
    openDialog(`<h2>식당 일본어 한마디</h2>
      ${big ? `<div class="ja-big" lang="ja">${esc(big[1])}</div><p class="ja-hint">${esc(big[0])}</p>
        <button class="btn primary ja-speak" data-say="${esc(big[1])}">${IC.speak}일본어로 읽어주기</button>` : `<p class="pv-muted">누르면 크게 보여요. 화면을 보여 주거나 읽어주기를 눌러 보세요.</p>`}
      <div class="phr-list">${PHRASES.map(([ko, ja], k) => `<div class="pv-ja-row"><button class="pv-ja ${k === sel ? "on" : ""}" data-phr="${k}"><small>${esc(ko)}</small><span lang="ja">${esc(ja)}</span></button><button class="btn spk" data-say="${esc(ja)}" aria-label="일본어로 읽기">${IC.speak}</button></div>`).join("")}</div>
      <div class="dlg-actions"><span class="spacer"></span><button class="btn" data-close>닫기</button></div>`);
    dlg.querySelector(".dlg-body").scrollTop = 0;
    dlg.onclick = (e) => { const b = e.target.closest("[data-phr]"); if (b) openPhrases(Number(b.dataset.phr)); };
  }
  function openInstall() {
    dlg.dataset.sticky = "";
    openDialog(`<h2>홈 화면에 추가하기</h2>
      <p>홈 화면에 추가하면 앱처럼 열려요. <b>인터넷이 끊겨도 일정·내비 정보·일본어 주소를 볼 수 있어요.</b> 지도는 인터넷이 있을 때만 보여요.</p>
      <ol>
        <li><b>아이폰 크롬:</b> 주소창 오른쪽 <b>공유(⬆︎)</b> → <b>홈 화면에 추가</b></li>
        <li><b>아이폰 사파리:</b> 아래쪽 <b>공유(⬆︎)</b> → <b>홈 화면에 추가</b></li>
        <li><b>안드로이드 크롬:</b> 오른쪽 위 <b>⋮</b> → <b>홈 화면에 추가</b></li>
      </ol>
      <p>여행 전에 와이파이에서 한 번 열어 두면, 비행기 모드에서도 일정이 열려요.</p>
      <div class="dlg-actions"><button class="btn primary" data-close>알겠어요</button></div>`);
  }

  /* ---------- 장소 정보 미리 받기 (일본어 이름·주소·전화·영업시간) ---------- */
  async function fillPlaceInfo() {
    if (!apiKey || !navigator.onLine) return;
    const seen = new Set(), todo = [];
    trip.days.forEach((d) => d.places.forEach((p) => {
      if (p.placeId && !(p.ja?.v >= 2) && !seen.has(p.placeId)) { seen.add(p.placeId); todo.push(p); }
    }));
    let n = 0;
    for (const p of todo) {
      try { await fetchJa(p); n++; } catch (e) { console.warn(e); break; }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (n) render();
  }

  /* ---------- 일본어로 보기·듣기 ---------- */
  // 구글에 등록된 일본어 장소 이름 + 짧은 주소 (한 번 받으면 일정에 저장)
  const cleanAddr = (a) => String(a || "").normalize("NFKC").replace(/^日本、?\s*/, "").replace(/〒?\d{3}-\d{4}\s*/, "").trim();
  async function fetchJa(p) {
    if (!p.placeId) return null;
    if (!apiKey) throw new Error("Google API 키가 없어요");
    const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(p.placeId)}?languageCode=ja&regionCode=JP`, {
      headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "displayName,shortFormattedAddress,formattedAddress,nationalPhoneNumber,regularOpeningHours" },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
    const info = { name: j.displayName?.text || "", addr: cleanAddr(j.shortFormattedAddress || j.formattedAddress), tel: (j.nationalPhoneNumber || "").normalize("NFKC"), v: 2 };
    const periods = j.regularOpeningHours?.periods;
    const hours = Array.isArray(periods)
      ? periods.filter((x) => x.open).map((x) => [x.open.day, x.open.hour * 60 + (x.open.minute || 0), x.close ? x.close.day : null, x.close ? x.close.hour * 60 + (x.close.minute || 0) : null])
      : null;
    trip.days.forEach((d) => d.places.forEach((q) => {
      if (q.placeId !== p.placeId) return;
      q.ja = q.ja?.manual ? { ...q.ja, tel: info.tel, v: 2 } : { ...info };
      if (hours) q.hours = hours; else delete q.hours;
    }));
    save(); // 캐시 (이 기기 변경으로 치지 않음)
    return p.ja;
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
  const needsInfo = (p) => !!p.placeId && !(p.ja?.v >= 2);
  // 일본어·전화·영업시간 (없으면 구글에서 받아 옴)
  async function ensureJa(p) {
    if (needsInfo(p) && navigator.onLine) await fetchJa(p);
    return p.ja || null;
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
    const di = trip.days.indexOf(day);
    const i = day.places.indexOf(p);
    const s = schedule(day)[i];
    if (isChanged(id)) { clearChanged(id); render(); }
    const tel = telOf(p), ja = p.ja || {};
    const row = (kind, label, v, extra = "") => `<div class="pv-ja-row"><button class="pv-ja ${kind === "tel" || kind === "mapcode" ? "pv-digits" : ""}" data-big="${kind}" ${kind === "name" || kind === "addr" ? 'lang="ja"' : ""}><small>${label}</small>${esc(v)}</button>${extra}</div>`;
    const navRows = [];
    if (tel) navRows.push(row("tel", "전화번호 · 내비 '電話番号' 검색", tel, `<a class="btn spk" href="tel:${esc(tel.replace(/[^\d+]/g, ""))}" aria-label="전화 걸기">${IC.phone}</a>`));
    if (p.mapcode) navRows.push(row("mapcode", "맵코드 · 내비 'マップコード' 검색", p.mapcode));
    if (ja.name) navRows.push(row("name", "일본어 이름", ja.name, `<button class="btn spk" data-say="${esc(ja.name)}" aria-label="일본어로 읽기">${IC.speak}</button>`));
    if (ja.addr && ja.addr !== ja.name) navRows.push(row("addr", "일본어 상세주소", ja.addr, `<button class="btn spk" data-say="${esc(ja.addr)}" aria-label="일본어로 읽기">${IC.speak}</button>`));
    const loading = needsInfo(p) && navigator.onLine;
    if (!tel && !p.mapcode && !loading) navRows.push(`<p class="pv-muted">전화번호·맵코드가 없어요.${editMode ? " <b>수정</b>에서 넣을 수 있어요." : ""}
      <a href="https://www.google.com/search?q=${encodeURIComponent((ja.name || p.name) + " マップコード")}" target="_blank" rel="noopener">맵코드 찾아보기 ↗</a></p>`);
    const hi = hoursIssue(day, p, s), ht = hoursText(day, p);
    const md = i > 0 ? legMode(day, day.legs[i - 1]) : "DRIVE";
    dlg.dataset.sticky = "";
    dlg.dataset.pid = id;
    openDialog(`
      <div class="pv-head"><span class="pv-num" style="background:${colorOf(di)}">${i + 1}</span><h2>${esc(p.name)}</h2></div>
      ${p.address ? `<p class="pv-addr">${esc(p.address)}</p>` : ""}
      <p class="pv-time">Day ${di + 1} · ${fmtClock(s.arrive)} – ${fmtClock(s.depart)} (${fmtDur(Number(p.stay) || 0)} 머묾)
        ${p.critical && p.fixed ? `<span class="flag crit">${esc(p.fixed)}까지 꼭 도착</span>` : ""}${s.late > 0 ? `<span class="flag red">희망보다 ${fmtDur(s.late)} 늦음</span>` : ""}</p>
      ${p.tags?.some((t) => TAGS[t] && !MOVE.includes(t)) ? `<div class="p-tags">${p.tags.filter((t) => TAGS[t] && !MOVE.includes(t)).map((t) => `<span>${TAGS[t]}</span>`).join("")}</div>` : ""}
      <div class="pv-sec">
        <div class="pv-label">내비 정보 <small>누르면 크게 보여요</small></div>
        ${navRows.join("")}
        ${loading ? `<p class="pv-muted" id="pvLoading">구글에서 전화번호·일본어 정보를 불러오는 중…</p>` : ""}
      </div>
      ${ht ? `<div class="pv-sec"><div class="pv-label">이날 영업시간 <small>구글 정보라 다를 수 있어요</small></div>
        <p class="pv-memo">${esc(ht)}</p>
        ${hi ? `<p class="pv-warn">${esc(hi.text)}${tel ? ` · <a href="tel:${esc(tel.replace(/[^\d+]/g, ""))}">전화로 확인</a>` : ""}</p>` : ""}</div>` : ""}
      ${guideHtml(p)}
      ${tabelogOf(p) ? `<div class="pv-sec"><div class="pv-label">타베로그 <small>${p.tabelog ? "폰에선 한국어 타베로그 앱, 없으면 한국어판 웹(자동 번역)" : "타베로그 페이지가 없어서 구글맵 리뷰로 봐요"}</small></div><div class="pv-links">${tabelogBtns(p)}</div></div>` : ""}
      ${p.rain ? `<div class="pv-sec"><div class="pv-label">비 올 때 대안</div><p class="pv-memo">${esc(p.rain)}</p></div>` : ""}
      <div class="pv-sec">
        <div class="pv-label">메모 ${editMode ? `<button class="pv-edit-memo" data-pmemo>메모 ${p.memo ? "수정" : "쓰기"}</button>` : ""}</div>
        ${p.memo ? `<p class="pv-memo" ${editMode ? "data-pmemo" : ""}>${esc(p.memo)}</p>` : `<p class="pv-muted" ${editMode ? "data-pmemo" : ""}>메모가 없어요.${editMode ? " 눌러서 써 보세요." : ""}</p>`}
      </div>
      <div class="dlg-actions">
        <a class="btn" href="${navUrl(p, md)}" target="_blank" rel="noopener">${IC.nav}길안내</a>
        <a class="btn" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}${p.placeId ? `&query_place_id=${encodeURIComponent(p.placeId)}` : ""}" target="_blank" rel="noopener">구글맵 ↗</a>
        <span class="spacer"></span>
        <button class="btn" data-close>닫기</button>
        ${editMode ? `<button class="btn primary" data-pedit="${p.id}">수정</button>` : ""}
      </div>`);
    if (loading) {
      ensureJa(p).then(() => { if (dlg.open && dlg.dataset.pid === id && $("#pvLoading")) { placeView(id); renderPlaces(curDay() || day); } })
        .catch((e) => { const el = $("#pvLoading"); if (el) el.textContent = `정보를 불러오지 못했어요 (${e.message})`; });
    }
    dlg.onclick = (e) => {
      const big = e.target.closest("[data-big]");
      if (big) { openBig(p.id, big.dataset.big); return; }
      const bt = e.target.closest("[data-bigtext]");
      if (bt) { bigText(p, bt.dataset.bigtext); return; }
      if (e.target.closest("[data-pedit]")) placeEditView(p.id);
      else if (e.target.closest("[data-pmemo]")) placeEditView(p.id, "memo");
    };
  }

  // 수정: 이름 · 메모 · 비 올 때 · 태그 · 꼭 지킬 시간 · 내비 정보 · 일본어 · 장소 바꾸기(검색)
  function placeEditView(id, focusField = "") {
    const f = findPlace(id);
    if (!f) return;
    const { day, p } = f;
    let picked = null; // 검색으로 고른 새 장소
    const ja = p.ja || {};
    const tags = new Set(p.tags || []);
    dlg.dataset.sticky = "1"; // 바깥을 눌러도 닫히지 않게 (입력 내용 보호)
    dlg.dataset.pid = id;
    openDialog(`
      <h2>장소 수정</h2>
      <div class="pe-form">
        <label>장소 이름 <input id="peName" value="${esc(p.name)}" autocomplete="off" enterkeyhint="done"></label>
        <label>메모 <textarea id="peMemo" rows="3" placeholder="예: 주차장은 건물 뒤, 아기 의자 있음">${esc(p.memo || "")}</textarea></label>
        <label>비 올 때 대안 <input id="peRain" value="${esc(p.rain || "")}" placeholder="예: 실내 매장 위주로 짧게 / 아메리칸빌리지 쇼핑몰" autocomplete="off"></label>
        <div class="pe-field"><span>표시</span>
          <div class="pe-tags">${Object.entries(TAGS).map(([k, v]) => `<label class="pe-chk"><input type="checkbox" data-tag="${k}" ${tags.has(k) ? "checked" : ""}> ${v}</label>`).join("")}</div>
        </div>
        <div class="pe-field"><span>꼭 지켜야 하는 시간 <small>(렌터카 반납·체크인·비행기 등)</small></span>
          <div class="pe-row"><input type="time" id="peFixed" value="${esc(p.fixed || "")}" aria-label="희망 도착 시간">
          <label class="pe-chk"><input type="checkbox" id="peCrit" ${p.critical ? "checked" : ""}> 꼭 지킬 시간</label></div>
        </div>
        <label>전화번호 <small>${ja.tel && !p.tel ? `(구글: ${esc(ja.tel)})` : "(내비 검색용)"}</small>
          <input id="peTel" type="tel" inputmode="tel" value="${esc(p.tel || "")}" placeholder="${esc(ja.tel || "예: 0980-48-3748")}" autocomplete="off"></label>
        <label>타베로그 주소 <small>(가게 페이지 주소를 붙여넣기)</small>
          <input id="peTb" type="url" inputmode="url" value="${esc(p.tabelog || "")}" placeholder="https://tabelog.com/okinawa/…" autocomplete="off"></label>
        <label>맵코드 <small>(숙소 안내문이나 '장소명 マップコード' 검색)</small>
          <input id="peMap" inputmode="text" value="${esc(p.mapcode || "")}" placeholder="예: 553 075 797*77" autocomplete="off"></label>
        <label>일본어 이름 <small>${p.placeId ? "(비우면 구글에서 자동)" : "(구글에 없는 장소라 직접 넣어 주세요)"}</small>
          <input id="peJaName" lang="ja" value="${esc(ja.manual ? ja.name || "" : "")}" placeholder="${esc(ja.name || "例: 美ら海水族館")}" autocomplete="off"></label>
        <label>일본어 상세주소 <small>(짧게)</small>
          <input id="peJaAddr" lang="ja" value="${esc(ja.manual ? ja.addr || "" : "")}" placeholder="${esc(ja.addr || "例: 本部町石川424")}" autocomplete="off"></label>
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
          ["#peJaName", "#peJaAddr", "#peTel"].forEach((s) => { $(s).value = ""; $(s).placeholder = "저장하면 구글에서 다시 받아요"; });
        } catch (err) { console.error(err); toast("장소 정보를 가져오지 못했어요"); }
      };
      ac.addEventListener("gmp-select", (ev) => ev.placePrediction && pick(ev.placePrediction.toPlace()));
      ac.addEventListener("gmp-placeselect", (ev) => ev.place && pick(ev.place));
    }
    dlg.onclick = (e) => {
      if (e.target.closest("[data-pcancel]")) { placeView(id); return; }
      if (!e.target.closest("[data-psave]")) return;
      p.name = $("#peName").value.trim() || p.name;
      p.memo = $("#peMemo").value.trim();
      const rain = $("#peRain").value.trim();
      if (rain) p.rain = rain; else delete p.rain;
      const tg = [...dlg.querySelectorAll("[data-tag]")].filter((x) => x.checked).map((x) => x.dataset.tag);
      if (tg.length) p.tags = tg; else delete p.tags;
      p.fixed = $("#peFixed").value || "";
      if ($("#peCrit").checked) p.critical = true; else delete p.critical;
      if (p.critical && !p.fixed) toast("꼭 지킬 시간을 넣어야 표시가 보여요");
      let moved = false;
      if (picked) {
        Object.assign(p, { address: picked.address, lat: picked.lat, lng: picked.lng });
        if (picked.placeId) p.placeId = picked.placeId; else delete p.placeId;
        delete p.hours;
        moved = true;
      }
      const tel = $("#peTel").value.trim(), mc = $("#peMap").value.trim();
      const jn = $("#peJaName").value.trim(), jaAddr = $("#peJaAddr").value.trim();
      if (tel) p.tel = tel; else delete p.tel;
      if (mc) p.mapcode = mc; else delete p.mapcode;
      const tb = $("#peTb").value.trim();
      if (/^https:\/\/(s\.)?tabelog\.com\//.test(tb)) p.tabelog = tb; else if (!tb) delete p.tabelog; else toast("타베로그 주소(https://tabelog.com/…)만 넣을 수 있어요");
      if (jn || jaAddr) p.ja = { ...(moved ? {} : p.ja || {}), name: jn, addr: jaAddr, manual: true };
      else if (moved || p.ja?.manual) delete p.ja;
      // 같은 위치(같은 숙소 등)의 다른 카드에도 내비·일본어 정보를 함께 적용
      trip.days.forEach((d) => d.places.forEach((q) => {
        if (q === p || ll5(q) !== ll5(p)) return;
        if (p.tel) q.tel = p.tel; else delete q.tel;
        if (p.mapcode) q.mapcode = p.mapcode; else delete q.mapcode;
        if (p.ja?.manual) q.ja = { ...p.ja };
      }));
      changed(day, { reroute: moved, fit: moved });
      if (needsInfo(p)) fetchJa(p).then(() => { render(); if (dlg.open && dlg.dataset.pid === id && !dlg.dataset.sticky) placeView(id); }).catch(() => {});
      toast("장소를 수정했어요");
      placeView(id);
    };
    $("#peName").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
  }

  // 크게 보기: 전화번호 · 맵코드 · 일본어 이름 · 일본어 상세주소 (+ 일본어 읽기)
  // 메뉴 이름 등 일본어 한 줄을 크게 (가게 직원에게 보여 주기)
  function bigText(p, text) {
    openDialog(`<p class="ja-hint">${esc(p.name)}</p>
      <div class="ja-big" lang="ja">${esc(text)}</div>
      <p class="ja-hint">가게 직원에게 화면을 보여 주세요.</p>
      <button class="btn primary ja-speak" data-say="${esc(text)}">${IC.speak}일본어로 읽어주기</button>
      <div class="dlg-actions"><span class="spacer"></span><button class="btn" data-back>장소 보기</button><button class="btn" data-close>닫기</button></div>`);
    dlg.onclick = (e) => { if (e.target.closest("[data-back]")) placeView(p.id); };
  }
  async function openBig(id, kind = "addr") {
    const f = findPlace(id);
    if (!f) return;
    const { p } = f;
    dlg.dataset.sticky = "";
    dlg.dataset.pid = id;
    let err = "";
    if (needsInfo(p)) {
      openDialog(`<p class="pv-muted">불러오는 중…</p>`);
      try { await ensureJa(p); } catch (e) { err = e.message; }
    }
    const ja = p.ja || {}, tel = telOf(p);
    const items = [
      ["tel", "전화", tel, "렌터카 내비의 '電話番号(전화번호)' 검색에 입력하세요."],
      ["mapcode", "맵코드", p.mapcode, "렌터카 내비의 'マップコード(맵코드)' 검색에 입력하세요."],
      ["name", "이름", ja.name, "현지 분이나 택시 기사님께 보여 주세요."],
      ["addr", "주소", ja.addr !== ja.name ? ja.addr : "", "현지 분이나 택시 기사님께 보여 주세요."],
    ].filter((x) => x[2]);
    const cur = items.find((x) => x[0] === kind) || items[0];
    if (!cur) {
      openDialog(`<h2>내비 정보</h2><p>${err ? `정보를 불러오지 못했어요 (${esc(err)}).` : "아직 전화번호·맵코드·일본어 정보가 없어요."}</p>
        <p>${editMode ? "<b>수정</b>에서 직접 넣을 수 있어요." : "편집 모드의 <b>수정</b>에서 넣을 수 있어요."}
        <a href="https://www.google.com/search?q=${encodeURIComponent(p.name + " マップコード")}" target="_blank" rel="noopener">맵코드 찾아보기 ↗</a></p>
        <div class="dlg-actions"><button class="btn" data-back>장소 보기</button><button class="btn" data-close>닫기</button></div>`);
    } else {
      const [k, , text, hint] = cur;
      const isJa = k === "name" || k === "addr";
      const other = ja.name === ja.addr ? "" : k === "addr" ? ja.name : k === "name" ? ja.addr : "";
      openDialog(`
        <p class="ja-hint">${esc(p.name)}</p>
        ${items.length > 1 ? `<div class="big-tabs">${items.map(([kk, label]) => `<button class="${kk === k ? "on" : ""}" data-bigk="${kk}">${label}</button>`).join("")}</div>` : ""}
        <div class="ja-big ${isJa ? "" : "digits"}" ${isJa ? 'lang="ja"' : ""}>${esc(text)}</div>
        ${other ? `<div class="ja-sub" lang="ja">${esc(other)}</div>` : ""}
        <p class="ja-hint">${hint}</p>
        ${isJa ? `<button class="btn primary ja-speak" data-say="${esc(text)}">${IC.speak}일본어로 읽어주기</button>`
          : k === "tel" ? `<a class="btn primary ja-speak" href="tel:${esc(text.replace(/[^\d+]/g, ""))}">${IC.phone}전화 걸기</a>` : ""}
        <div class="dlg-actions">
          <button class="btn" data-copy="${esc(text)}">복사</button>
          <span class="spacer"></span>
          <button class="btn" data-back>장소 보기</button>
          <button class="btn" data-close>닫기</button>
        </div>`);
    }
    dlg.onclick = (e) => {
      const b = e.target.closest("[data-bigk]");
      if (b) { openBig(id, b.dataset.bigk); return; }
      if (e.target.closest("[data-back]")) placeView(id);
    };
  }

  document.addEventListener("click", (e) => {
    const s = e.target.closest("[data-say]");
    if (s) { speakJa(s.dataset.say); return; }
    const c = e.target.closest("[data-copy]");
    if (c) navigator.clipboard?.writeText(c.dataset.copy).then(() => toast("복사했어요. 내비·지도 앱 검색창에 붙여넣으세요"), () => toast("복사하지 못했어요"));
  });

  /* ---------- 모바일: 구글맵·타베로그 링크를 앱으로 열기 ---------- */
  // 링크의 href는 웹 주소 그대로 두고(길게 눌러 복사 가능), 누를 때만 앱 주소로 바꿔 열어요.
  // 타베로그는 한국어 앱 'Tabelog - 일본 현지 맛집 찾기'(com.kakaku.tabelog.tourists)로 보내요.
  //  - 이 앱은 tabelog.com 링크를 받지 않아요. 그래서 타베로그 한국어판 웹이 쓰는 앱 주소
  //    (tabelog-tourists://rstdtl/<가게번호>/top|menu|review/, OneLink tabelog-tourists.onelink.me/3eEh)를 그대로 써요.
  // 구글맵: 아이폰은 google.com/maps가 구글맵 앱에 연결돼 있지 않아서 comgooglemapsurl://을 써요.
  // 안드로이드: intent:// (앱이 없으면 browser_fallback_url로 웹이 열림)
  // 아이폰: 사파리·크롬에선 타베로그를 OneLink(유니버설 링크, 앱이 없으면 af_r로 한국어 웹)로,
  //         홈 화면 앱·구글맵은 앱 주소로 열고, 2.5초 안에 앱으로 안 넘어가면 웹으로 열어요.
  const UA = navigator.userAgent;
  const IS_ANDROID = /Android/i.test(UA);
  const IS_IOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const STANDALONE = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const appLinksOn = () => localStorage.getItem("appLinks") !== "off";
  function appTarget(href) {
    let u; try { u = new URL(href); } catch { return null; }
    if (u.protocol !== "https:") return null;
    if ((/^(www\.)?google\.[a-z.]+$/.test(u.hostname) && u.pathname.startsWith("/maps")) || u.hostname === "maps.google.com") {
      return {
        android: `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.google.android.apps.maps;S.browser_fallback_url=${encodeURIComponent(href)};end`,
        ios: "comgooglemapsurl://" + href.replace(/^https:\/\//, ""),
      };
    }
    const m = /^(s\.)?tabelog\.com$/.test(u.hostname) && u.pathname.match(/^\/(?:(?:kr|en|cn|tw|th)\/)?[a-z]+\/A\d+\/A\d+\/(\d+)\/(dtlmenu\/|dtlrvwlst\/|dtlphotolst\/)?$/);
    if (m) {
      const page = { "dtlmenu/": "menu", "dtlrvwlst/": "review", "dtlphotolst/": "photo" }[m[2]] || "top";
      const dp = `tabelog-tourists://rstdtl/${m[1]}/${page}/`;
      const one = new URL("https://tabelog-tourists.onelink.me/3eEh");
      one.searchParams.set("af_dp", dp);
      one.searchParams.set("deep_link_value", dp);
      one.searchParams.set("pid", "tabelog_tourists");
      one.searchParams.set("af_r", href); // 앱이 없으면 원래 링크(한국어판 웹)로
      return {
        android: `intent://rstdtl/${m[1]}/${page}/#Intent;scheme=tabelog-tourists;package=com.kakaku.tabelog.tourists;S.browser_fallback_url=${encodeURIComponent(href)};end`,
        ios: dp,
        iosLink: one.toString(),
      };
    }
    return null;
  }
  function openWithFallback(appUrl, webUrl) {
    let gone = false;
    const off = () => { if (document.hidden) gone = true; };
    const hide = () => { gone = true; };
    document.addEventListener("visibilitychange", off);
    window.addEventListener("pagehide", hide);
    location.href = appUrl;
    setTimeout(() => {
      document.removeEventListener("visibilitychange", off);
      window.removeEventListener("pagehide", hide);
      if (!gone && !document.hidden) window.open(webUrl, "_blank", "noopener");
    }, 2500);
  }
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!(IS_ANDROID || IS_IOS) || !appLinksOn()) return;
    const a = e.target.closest("a[href]");
    if (!a) return;
    const t = appTarget(a.href);
    if (!t) return;
    e.preventDefault();
    if (IS_ANDROID) { location.href = t.android; return; }
    if (t.iosLink && !STANDALONE) { location.href = t.iosLink; return; }
    openWithFallback(t.ios, a.href);
  }, true);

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
  let startedToday = false;
  (async () => {
  // 저장된 일정이 없을 때의 빈 일정(오늘 날짜)은 세지 않아요. 공유 일정을 받은 뒤 오늘로 이동해요
  if (saved) { const ti = trip.days.findIndex((d) => d.date === nowJST().date); if (ti >= 0) { active = ti; startedToday = true; } }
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
    initMap().catch((e) => {
      console.error(e);
      if (!navigator.onLine) {
        const ov = $("#mapOverlay");
        ov.innerHTML = `<div class="setup"><h2>오프라인이에요</h2><p>지도는 인터넷이 연결되면 보여요. 일정·내비 정보·일본어 주소는 지금도 볼 수 있어요.</p></div>`;
        ov.classList.add("show");
      } else showKeySetup(`지도를 불러오지 못했어요: ${e.message}`);
    });
    window.addEventListener("online", () => { if (!gmReady) location.reload(); }, { once: true });
  }
  // 공유된 최신 일정 확인 (없거나 실패하면 이 기기의 일정 그대로)
  await syncFromShared();
  document.title = trip.title;
  const ti = trip.days.findIndex((d) => d.date === nowJST().date);
  if (ti >= 0 && !startedToday) { active = ti; startedToday = true; }
  render();
  if (gmReady) draw(true);
  loadWeather();
  fillPlaceInfo();
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
  })();
})();
