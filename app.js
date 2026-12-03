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
  const newDay = (date) => ({ id: uid(), date, start: "09:00", mode: "DRIVE", places: [], legs: [], routeKey: "" });
  const modeOf = (day) => (day.mode === "WALK" ? "WALK" : "DRIVE");
  const modeIcon = (day) => (modeOf(day) === "WALK" ? "🚶" : "🚗");
  const newTrip = () => ({ title: "일본 여행", days: [newDay(today())] });

  const saved = load();
  let trip = saved || newTrip();
  let active = 0;
  let focusId = null;
  let apiKey = "";
  let gmReady = false;
  let map, infoWin, AdvancedMarker, PlaceCls;
  let overlays = [];
  const routing = new Set(); // 경로 계산 중인 day id

  function load() {
    try {
      const t = JSON.parse(safeGet(STORE));
      if (t && Array.isArray(t.days) && t.days.length) return t;
    } catch { /* 무시 */ }
    return null;
  }
  function save() { safeSet(STORE, JSON.stringify(trip)); }
  // 페이지와 함께 올려 둔 기본 일정(trip.json)
  async function loadBundled() {
    try {
      const r = await fetch("trip.json", { cache: "no-cache" });
      if (!r.ok) return null;
      const t = await r.json();
      return Array.isArray(t.days) && t.days.length ? t : null;
    } catch { return null; }
  }
  const colorOf = (i) => COLORS[i % COLORS.length];
  const curDay = () => (active === ALL ? null : trip.days[active]);

  /* ---------- 일정 계산 ---------- */
  function schedule(day) {
    let t = toMin(day.start) ?? 540;
    return day.places.map((p, i) => {
      if (i > 0) { const leg = day.legs[i - 1]; t += leg ? Math.round(leg.sec / 60) : 0; }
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
    const drive = day.legs.reduce((a, l) => a + (l.sec || 0), 0) / 60;
    const dist = day.legs.reduce((a, l) => a + (l.m || 0), 0);
    const end = sch.length ? sch[sch.length - 1].depart : null;
    const lates = sch.filter((s) => s.late > 0).length;
    return { drive, dist, end, lates, sch };
  }

  /* ---------- 경로 계산 (Google Routes API) ---------- */
  const routeKeyOf = (day) => modeOf(day) + ":" + day.places.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join("|");

  async function ensureRoute(day) {
    if (!gmReady) return;
    if (day.places.length < 2) { day.legs = []; day.routeKey = ""; return; }
    const key = routeKeyOf(day);
    if (day.routeKey === key && day.legs.length === day.places.length - 1) return;
    if (routing.has(day.id)) return;
    routing.add(day.id);
    render();
    try {
      day.legs = await computeLegs(day.places, modeOf(day));
      day.routeKey = key;
      save();
    } catch (e) {
      console.error(e);
      toast(`경로 계산 실패: ${e.message}`);
      day.legs = day.places.slice(1).map(() => ({ sec: 0, m: 0, poly: null, fail: true }));
      day.routeKey = "";
    } finally {
      routing.delete(day.id);
      render();
      // 경로가 새로 나오면 그날(또는 전체) 동선이 한눈에 보이게 맞춤
      draw(active === ALL || trip.days[active] === day);
    }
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
    renderTabs();
    const day = curDay();
    $("#addBox").style.display = day ? "" : "none";
    if (!day) { renderOverview(); return; }
    renderDayHead(day);
    renderPlaces(day);
    renderSummary(day);
  }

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
        <label class="field">이동 <select data-day="mode">
          <option value="DRIVE" ${modeOf(day) === "DRIVE" ? "selected" : ""}>🚗 자동차</option>
          <option value="WALK" ${modeOf(day) === "WALK" ? "selected" : ""}>🚶 도보</option>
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
      if (i > 0) {
        const leg = day.legs[i - 1];
        let txt;
        const ic = modeIcon(day);
        if (busy || !leg) txt = gmReady ? `${ic} 경로 계산 중…` : `${ic} 지도 연결 후 계산돼요`;
        else if (leg.fail) txt = "⚠ 경로를 찾지 못했어요 (페리·항공 구간일 수 있어요)";
        else txt = `${ic} ${fmtDur(leg.sec / 60)} · ${fmtKm(leg.m)}`;
        html.push(`<li class="leg ${leg?.fail ? "fail" : ""}" style="--leg-color:${color}"><span>${txt}</span></li>`);
      }
      const s = sch[i];
      const badges = [];
      if (s.late > 0) badges.push(`<span class="badge warn">희망보다 ${fmtDur(s.late)} 늦음</span>`);
      if (s.wait > 0) badges.push(`<span class="badge wait">${fmtDur(s.wait)} 여유</span>`);
      html.push(`
        <li class="place ${focusId === p.id ? "focus" : ""}" data-id="${p.id}" draggable="true">
          <div class="num" style="background:${color}" title="끌어서 순서 바꾸기">${i + 1}</div>
          <div class="p-main">
            <div class="p-name" data-act="focus">${esc(p.name)}</div>
            ${p.address ? `<div class="p-addr">${esc(p.address)}</div>` : ""}
            ${p.memo ? `<div class="p-memo">${esc(p.memo)}</div>` : ""}
            <div class="p-time"><span class="range">${fmtClock(s.arrive)} – ${fmtClock(s.depart)}</span>${badges.join("")}</div>
            <div class="p-inputs">
              <label class="field">머무는 시간 <input type="number" min="0" step="10" data-p="stay" value="${Number(p.stay) || 0}">분</label>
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

  function renderSummary(day) {
    const el = $("#daySummary");
    if (!day.places.length) { el.innerHTML = ""; return; }
    const s = daySummary(day);
    el.innerHTML = `
      <span>장소 <b>${day.places.length}곳</b></span>
      <span>${modeOf(day) === "WALK" ? "걷기" : "운전"} <b>${fmtDur(s.drive)}</b> · <b>${fmtKm(s.dist)}</b></span>
      <span>일정 종료 <b>${fmtClock(s.end)}</b></span>
      ${s.lates ? `<span style="color:var(--warn)">⚠ 늦는 곳 ${s.lates}곳</span>` : ""}`;
  }

  function renderOverview() {
    $("#dayHead").innerHTML = "";
    $("#daySummary").innerHTML = "";
    const totDrive = trip.days.reduce((a, d) => a + daySummary(d).drive, 0);
    const totDist = trip.days.reduce((a, d) => a + daySummary(d).dist, 0);
    $("#places").innerHTML = `
      <li class="overview">
        ${trip.days.map((d, i) => {
          const s = daySummary(d);
          return `<div class="ov-day" data-goto="${i}">
            <div class="ov-title"><span class="dot" style="background:${colorOf(i)}"></span>Day ${i + 1} · ${esc(fmtDate(d.date))}</div>
            <div class="ov-places">${d.places.length ? d.places.map((p) => esc(p.name)).join(" → ") : "장소 없음"}</div>
            ${d.places.length ? `<div class="ov-meta">${esc(d.start)} 출발 · ${modeOf(d) === "WALK" ? "걷기" : "운전"} ${fmtDur(s.drive)} (${fmtKm(s.dist)}) · ${fmtClock(s.end)} 종료${s.lates ? ` · <span style="color:var(--warn)">⚠ 늦는 곳 ${s.lates}곳</span>` : ""}</div>` : ""}
          </div>`;
        }).join("")}
        <div class="ov-meta" style="color:var(--muted)">전체 운전 ${fmtDur(totDrive)} · ${fmtKm(totDist)}</div>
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
    const mid = ps.slice(1, -1).slice(0, 9); // 구글맵 링크는 경유지 9곳까지
    if (mid.length) u.searchParams.set("waypoints", mid.map(ll).join("|"));
    u.searchParams.set("travelmode", modeOf(day) === "WALK" ? "walking" : "driving");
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
        if (leg.poly) path = google.maps.geometry.encoding.decodePath(leg.poly);
        else path = [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }];
        path.forEach((pt) => bounds.extend(pt));
        const dashed = !leg.poly;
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
  function changed(day, { reroute = false, fit = false } = {}) {
    save();
    render();
    draw(fit);
    if (reroute && day) ensureRoute(day);
  }

  function addPlace(place, dayIndex = active) {
    if (dayIndex === ALL) dayIndex = 0;
    const day = trip.days[dayIndex];
    day.places.push({ id: uid(), stay: 60, fixed: "", ...place });
    active = dayIndex;
    focusId = day.places[day.places.length - 1].id;
    changed(day, { reroute: true, fit: day.places.length <= 2 });
    if (gmReady && day.places.length > 2) map.panTo({ lat: place.lat, lng: place.lng });
    document.querySelector(`.place[data-id="${focusId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    toast(`Day ${dayIndex + 1}에 '${place.name}' 추가`);
  }

  function move(day, from, to) {
    if (to < 0 || to >= day.places.length || from === to) return;
    const [p] = day.places.splice(from, 1);
    day.places.splice(to, 0, p);
    changed(day, { reroute: true });
  }

  // 클릭 이벤트 위임
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab],[data-act],[data-goto],[data-menu],#menuBtn");
    if (!e.target.closest("#menu, #menuBtn")) $("#menu").hidden = true;
    if (!t) return;

    if (t.id === "menuBtn") { $("#menu").hidden = !$("#menu").hidden; return; }
    if (t.dataset.menu) { $("#menu").hidden = true; menuAction(t.dataset.menu); return; }

    if (t.dataset.tab) {
      if (t.dataset.tab === "add") {
        const last = trip.days[trip.days.length - 1];
        trip.days.push(newDay(addDays(last?.date, 1)));
        active = trip.days.length - 1;
      } else active = Number(t.dataset.tab);
      focusId = null;
      infoWin?.close();
      changed(curDay(), { fit: true });
      return;
    }
    if (t.dataset.goto) { active = Number(t.dataset.goto); changed(curDay(), { fit: true }); return; }

    const day = curDay();
    const act = t.dataset.act;
    if (act === "del-day") {
      if (!confirm(`Day ${active + 1} 일정을 삭제할까요?`)) return;
      trip.days.splice(active, 1);
      active = Math.min(active, trip.days.length - 1);
      changed(curDay(), { fit: true });
      return;
    }
    const li = t.closest(".place");
    if (!li || !day) return;
    const idx = day.places.findIndex((p) => p.id === li.dataset.id);
    if (act === "up") move(day, idx, idx - 1);
    else if (act === "down") move(day, idx, idx + 1);
    else if (act === "del") { day.places.splice(idx, 1); infoWin?.close(); changed(day, { reroute: true }); }
    else if (act === "focus") focusPlace(li.dataset.id);
  });

  // 입력 변경
  document.addEventListener("change", (e) => {
    const t = e.target;
    const day = curDay();
    if (t.id === "tripTitle") { trip.title = t.value.trim() || "일본 여행"; save(); document.title = trip.title; return; }
    if (t.dataset.day && day) {
      day[t.dataset.day] = t.value;
      changed(day, { reroute: t.dataset.day === "mode" });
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
    if (!li || e.target.closest("input")) return;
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
      trip = sampleTrip(); active = 0; focusId = null;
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
      loadBundled().then((b) => {
        if (!b) { toast("공유된 기본 일정이 없어요"); return; }
        trip = b; active = 0; focusId = null;
        changed(curDay(), { fit: true });
        trip.days.forEach((d) => ensureRoute(d));
        toast("기본 일정으로 되돌렸어요");
      });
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
      t.days.forEach((d) => { d.id ||= uid(); d.places ||= []; d.legs ||= []; d.places.forEach((p) => (p.id ||= uid())); });
      trip = t; active = 0; focusId = null;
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
          address: place.formattedAddress || "",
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
  // 저장된 일정이 없거나 예시 일정뿐이면, 함께 올려 둔 기본 일정을 연다
  if (!saved || saved.title === "간사이 3일 자동차 여행") {
    const b = await loadBundled();
    if (b) { trip = b; save(); }
  }
  document.title = trip.title;
  render();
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
  })();
})();
