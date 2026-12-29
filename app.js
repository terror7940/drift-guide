/* 선상 표류·선진입 가이드 — app.js
 * 데이터: Open-Meteo Weather API (바람) · Open-Meteo Marine API (조류·해수면·파고)
 * 지도: MapLibre GL + OpenFreeMap 벡터 타일 (OpenMapTiles / OpenStreetMap)
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- constants
  var PORTS = [
    { id: 'gunsan',    name: '군산 비응항',    lat: 35.9367, lng: 126.5290, boat: { lat: 35.936, lng: 126.429 } },
    { id: 'yeosu',     name: '여수 국동항',    lat: 34.7270, lng: 127.7264, boat: { lat: 34.678, lng: 127.720 } },
    { id: 'tongyeong', name: '통영 국치항',    lat: 34.8343, lng: 128.3920, boat: { lat: 34.786, lng: 128.376 } },
    { id: 'nokdong',   name: '고흥 녹동항',    lat: 34.5257, lng: 127.1350, boat: { lat: 34.462, lng: 127.143 } },
    { id: 'yeongmok',  name: '태안 영목항',    lat: 36.3988, lng: 126.4269, boat: { lat: 36.352, lng: 126.392 } },
    { id: 'ocheon',    name: '보령 오천항',    lat: 36.4396, lng: 126.5194, boat: { lat: 36.392, lng: 126.478 } },
    { id: 'incheon',   name: '인천 연안부두',  lat: 37.4510, lng: 126.6010, boat: { lat: 37.394, lng: 126.545 } },
    { id: 'moseulpo',  name: '제주 모슬포항',  lat: 33.2164, lng: 126.2503, boat: { lat: 33.172, lng: 126.218 } }
  ];
  var FORECAST_DAYS = 3;
  var LEEWAY_NO_SPANGKA = 0.03;   // 스팽카 없음
  var LEEWAY_SPANGKA = 0.022;     // 스팽카 있음
  var GRID_N = 5, GRID_DLAT = 0.22, GRID_DLON = 0.26;
  var WIND_NAMES8 = ['북풍', '북동풍', '동풍', '남동풍', '남풍', '남서풍', '서풍', '북서풍'];
  var COMPASS16 = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
  var COMPASS8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  var SECTORS = ['선수', '우현 선수', '우현', '우현 선미', '선미', '좌현 선미', '좌현', '좌현 선수'];
  var DATE_LABELS = ['오늘', '내일', '모레'];

  var state = {
    port: PORTS[0],
    boat: { lat: PORTS[0].boat.lat, lng: PORTS[0].boat.lng },
    dates: [],
    dateIdx: 0,
    hour: new Date().getHours(),
    spangka: false,
    playing: false,
    weather: null,
    marine: null,
    grid: null,
    calc: null,
    loading: true,
    loadError: null,
    initialised: false,
    reqId: 0,
    realtime: true,      // 기본으로 실시간(지금) 모드
    rt: null,            // Open-Meteo current 스냅샷
    fetchedAt: null,     // 마지막으로 불러온 시각
    gpsOn: false
  };

  // ---------------------------------------------------------------- helpers
  function d2r(d) { return d * Math.PI / 180; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function norm360(a) { return ((a % 360) + 360) % 360; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function $id(id) { return document.getElementById(id); }

  function haversine(lat1, lon1, lat2, lon2) {
    var R = 6371000, p1 = d2r(lat1), p2 = d2r(lat2);
    var dp = d2r(lat2 - lat1), dl = d2r(lon2 - lon1);
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  function bearingOf(u, v) { return norm360(Math.atan2(u, v) * 180 / Math.PI); } // u=east, v=north (m/s)
  function kstNow() {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
      }).formatToParts(new Date());
      var o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      return { date: o.year + '-' + o.month + '-' + o.day, hour: parseInt(o.hour, 10) };
    } catch (e) {
      var d = new Date();
      return { date: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()), hour: d.getHours() };
    }
  }

  // ---------------------------------------------------------------- map
  var map = null;
  var anchorEl, portAnchorEl, boatGraphicEl, arrowSvgEl, driftArrowEl, entryRingEl;
  var arrowShaftEl, arrowShaftOuterEl, arrowHeadEl, arrowHeadOuterEl;
  var pBowEl, pStbdEl, pPortEl, pSternEl, driftPillEl, entryPillEl;
  var compassArrowEl, windMainEl, titleEl, subTextEl, statusLineEl;
  var portSelectEl, portTagEl, dateSegEl, chipsEl, playBtnEl, playIconEl, pauseIconEl;
  var cardNoEl, cardYesEl, miniBoat1El, miniBoat2El, cardWindArrow1El, cardWindArrow2El;
  var modalEl, modalTitleEl, modalBodyEl, hintEl;
  var liveBadgeEl, liveBadgeTextEl, liveMetaEl, nowBtnEl, refreshBtnEl, gpsBtnEl, toastEl, windSubEl;

  function buildStyle() {
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        om: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' }
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#234a38' } },
        { id: 'landuse', type: 'fill', source: 'om', 'source-layer': 'landuse',
          filter: ['all', ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false]],
          paint: { 'fill-color': '#2a5340', 'fill-opacity': 0.85 } },
        { id: 'landcover', type: 'fill', source: 'om', 'source-layer': 'landcover',
          filter: ['all', ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false]],
          paint: { 'fill-color': '#28503c', 'fill-opacity': 0.8 } },
        { id: 'water', type: 'fill', source: 'om', 'source-layer': 'water',
          filter: ['all', ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false], ['!=', ['get', 'brunnel'], 'tunnel']],
          paint: { 'fill-color': '#0c3350', 'fill-outline-color': '#4a86a0', 'fill-antialias': false } },
        { id: 'waterway', type: 'line', source: 'om', 'source-layer': 'waterway',
          paint: { 'line-color': '#124263', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 2.2] } },
        { id: 'boundary_state', type: 'line', source: 'om', 'source-layer': 'boundary',
          filter: ['==', ['get', 'admin_level'], 4],
          paint: { 'line-color': '#4d7f70', 'line-width': 1.1, 'line-dasharray': [2, 2], 'line-opacity': 0.5 } },
        { id: 'place', type: 'symbol', source: 'om', 'source-layer': 'place',
          filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
          layout: {
            'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']],
            'text-font': ['Noto Sans Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 8, 10, 12, 12.5],
            'text-max-width': 7
          },
          paint: { 'text-color': '#9cc7b9', 'text-halo-color': '#0f2a20', 'text-halo-width': 1.3, 'text-halo-blur': 0.4, 'text-opacity': 0.9 } }
      ]
    };
  }

  function initMap() {
    if (typeof maplibregl === 'undefined') {
      state.loadError = '지도 라이브러리를 불러오지 못했어요';
      showLoadError();
      return false;
    }
    try {
      map = new maplibregl.Map({
        container: 'map',
        style: buildStyle(),
        center: [state.boat.lng, state.boat.lat],
        zoom: 9.6,
        minZoom: 7,
        maxZoom: 15,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        doubleClickZoom: false,
        fadeDuration: 0
      });
    } catch (err) {
      state.loadError = '지도를 띄우지 못했어요 (WebGL 지원 확인)';
      showLoadError();
      return false;
    }
    map.touchZoomRotate.disableRotation();
    map.on('error', function () { /* 타일/네트워크 오류는 조용히 무시 */ });
    map.on('click', function (e) {
      if (dragState) return;
      hideHint();
      state.boat = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      positionBoat();
      if (state.calc) renderSheet(state.calc);
      loadData();
    });
    map.on('move', function () {
      positionBoat();
      positionPort();
      scheduleOverlay();
    });
    return true;
  }

  // ---------------------------------------------------------------- data
  function getJSON(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function fetchWeather(lat, lng) {
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) + '&longitude=' + lng.toFixed(4) +
      '&hourly=wind_speed_10m,wind_direction_10m' +
      '&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m' +
      '&wind_speed_unit=ms&timezone=Asia%2FSeoul&forecast_days=' + FORECAST_DAYS;
    return getJSON(url).then(function (d) {
      return { times: d.hourly.time, speed: d.hourly.wind_speed_10m, dir: d.hourly.wind_direction_10m, current: d.current || null };
    });
  }

  function fetchMarine(lat, lng) {
    var url = 'https://marine-api.open-meteo.com/v1/marine?latitude=' + lat.toFixed(4) + '&longitude=' + lng.toFixed(4) +
      '&hourly=ocean_current_velocity,ocean_current_direction,wave_height,sea_level_height_msl' +
      '&current=ocean_current_velocity,ocean_current_direction,wave_height,sea_level_height_msl' +
      '&timezone=Asia%2FSeoul&forecast_days=' + FORECAST_DAYS;
    return getJSON(url).then(function (d) {
      return {
        times: d.hourly.time,
        vel: d.hourly.ocean_current_velocity,   // km/h (Open-Meteo Marine 기본 단위)
        dir: d.hourly.ocean_current_direction,  // ° 흘러가는 방향 (0=북, 90=동)
        wave: d.hourly.wave_height,
        sea: d.hourly.sea_level_height_msl,
        current: d.current || null
      };
    });
  }

  function fetchGrid(lat, lng) {
    var lats = [], lons = [], latList = [], lonList = [];
    var i, j;
    for (i = 0; i < GRID_N; i++) lats.push(+(lat + (i - (GRID_N - 1) / 2) * GRID_DLAT).toFixed(4));
    for (j = 0; j < GRID_N; j++) lons.push(+(lng + (j - (GRID_N - 1) / 2) * GRID_DLON).toFixed(4));
    for (i = 0; i < GRID_N; i++) for (j = 0; j < GRID_N; j++) { latList.push(lats[i]); lonList.push(lons[j]); }
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + latList.join(',') + '&longitude=' + lonList.join(',') +
      '&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=Asia%2FSeoul&forecast_days=' + FORECAST_DAYS;
    return getJSON(url).then(function (d) {
      var arr = Array.isArray(d) ? d : [d];
      var cells = arr.map(function (x) {
        var sp = x.hourly.wind_speed_10m, di = x.hourly.wind_direction_10m, n = sp.length;
        var u = new Float32Array(n), v = new Float32Array(n), k, r;
        for (k = 0; k < n; k++) {
          r = d2r(di[k] + 180); // 바람이 불어가는 방향
          u[k] = sp[k] * Math.sin(r);
          v[k] = sp[k] * Math.cos(r);
        }
        return { u: u, v: v };
      });
      return { lats: lats, lons: lons, cells: cells };
    });
  }

  function loadData() {
    var id = ++state.reqId;
    state.loading = true;
    if (state.weather) statusLineEl.textContent = '불러오는 중…';
    if (refreshBtnEl) refreshBtnEl.classList.add('spinning');
    var lat = state.boat.lat, lng = state.boat.lng;
    return Promise.all([fetchWeather(lat, lng), fetchMarine(lat, lng), fetchGrid(lat, lng)]).then(function (res) {
      if (id !== state.reqId) return;
      state.weather = res[0];
      state.marine = res[1];
      state.grid = res[2];
      state.loading = false;
      state.loadError = null;
      state.fetchedAt = new Date();
      if (refreshBtnEl) refreshBtnEl.classList.remove('spinning');
      onDataLoaded();
    }).catch(function (err) {
      if (id !== state.reqId) return;
      state.loading = false;
      if (refreshBtnEl) refreshBtnEl.classList.remove('spinning');
      state.loadError = (err && err.message) || '네트워크 오류';
      showLoadError();
    });
  }

  function showLoadError() {
    statusLineEl.classList.add('error');
    statusLineEl.textContent = (state.loadError || '불러오기 실패') + ' · 다시 시도하려면 여기를 누르세요';
    if (!state.weather) {
      titleEl.textContent = '자료를 불러오지 못했어요';
      subTextEl.textContent = '인터넷 연결을 확인해 주세요';
    }
  }

  function onDataLoaded() {
    var times = state.weather.times, seen = {}, dates = [];
    times.forEach(function (t) { var dstr = t.slice(0, 10); if (!seen[dstr]) { seen[dstr] = true; dates.push(dstr); } });
    state.dates = dates;
    state.rt = buildRt();
    if (!state.initialised) {
      state.initialised = true;
      syncNowSelection();
    }
    if (state.realtime) syncNowSelection();
    state.dateIdx = clamp(state.dateIdx, 0, Math.max(0, dates.length - 1));
    buildDateSeg();
    buildChips();
    render();
    resetFlowParticles();
  }

  // ---------------------------------------------------------------- realtime (current)
  function numOrNull(v) { return (v == null || !isFinite(v)) ? null : +v; }

  function parseHourlyIdx(t) {
    if (!t || !state.weather || !state.weather.times) return null;
    var i = state.weather.times.indexOf(t.slice(0, 13) + ':00');
    return i >= 0 ? i : null;
  }

  function buildRt() {
    var wc = (state.weather && state.weather.current) || null;
    var mc = (state.marine && state.marine.current) || null;
    var rt = {
      time: null, interval: null,
      windSpeed: null, windFrom: null, windGust: null, temp: null,
      curKmh: null, curDir: null, wave: null, sea: null,
      tide: null, hourlyIdx: null
    };
    if (wc) {
      rt.time = wc.time || null;
      rt.interval = wc.interval || null;
      rt.windSpeed = numOrNull(wc.wind_speed_10m);
      rt.windFrom = numOrNull(wc.wind_direction_10m);
      rt.windGust = numOrNull(wc.wind_gusts_10m);
      rt.temp = numOrNull(wc.temperature_2m);
    }
    if (mc) {
      rt.time = rt.time || mc.time || null;
      rt.interval = rt.interval || mc.interval || null;
      rt.curKmh = numOrNull(mc.ocean_current_velocity);
      rt.curDir = numOrNull(mc.ocean_current_direction);
      rt.wave = numOrNull(mc.wave_height);
      rt.sea = numOrNull(mc.sea_level_height_msl);
    }
    var idx = parseHourlyIdx(rt.time);
    if (idx == null) {
      var k = kstNow();
      idx = parseHourlyIdx(k.date + 'T' + pad2(k.hour) + ':00');
    }
    // current 값이 비어 있으면 그 시각의 hourly 값으로 대신
    if (idx != null) {
      if (rt.windSpeed == null && state.weather.speed[idx] != null) rt.windSpeed = state.weather.speed[idx];
      if (rt.windFrom == null && state.weather.dir[idx] != null) rt.windFrom = state.weather.dir[idx];
      if (rt.curKmh == null && state.marine.vel[idx] != null) rt.curKmh = state.marine.vel[idx];
      if (rt.curDir == null && state.marine.dir[idx] != null) rt.curDir = state.marine.dir[idx];
      if (rt.sea == null && state.marine.sea[idx] != null) rt.sea = state.marine.sea[idx];
      if (rt.wave == null && state.marine.wave[idx] != null) rt.wave = state.marine.wave[idx];
    }
    rt.hourlyIdx = idx;
    if (rt.sea != null) rt.tide = tideFrom(state.marine.sea, rt.sea, rt.curKmh, idx);
    return rt;
  }

  function syncNowSelection() {
    var k = kstNow();
    var rtH = state.rt && state.rt.time ? parseInt(state.rt.time.slice(11, 13), 10) : NaN;
    var dateStr = state.rt && state.rt.time ? state.rt.time.slice(0, 10) : k.date;
    var h = isFinite(rtH) ? rtH : k.hour;
    var di = state.dates.indexOf(dateStr);
    if (di < 0) di = state.dates.indexOf(k.date);
    state.dateIdx = di >= 0 ? di : 0;
    state.hour = clamp(h, 0, 23);
  }

  // ---------------------------------------------------------------- compute
  function curIdx() {
    var maxI = state.weather ? state.weather.times.length - 1 : 0;
    return clamp(state.dateIdx * 24 + state.hour, 0, maxI);
  }

  function tideFrom(sl, cur, curSpeed, idx) {
    if (!sl || cur == null) return null;
    var prev = sl[idx - 1], next = sl[idx + 1];
    if (curSpeed != null && curSpeed < 0.45) return '정조';
    if (prev != null && next != null) {
      if ((cur - prev) >= 0 && (next - cur) <= 0) return '정조'; // 고조 무렵
      if ((cur - prev) <= 0 && (next - cur) >= 0) return '정조'; // 저조 무렵
    }
    var slope;
    if (prev != null && next != null) slope = (next - prev) / 2;
    else if (next != null) slope = next - cur;
    else if (prev != null) slope = cur - prev;
    else return null;
    if (slope > 0.05) return '들물';
    if (slope < -0.05) return '썰물';
    return '정조';
  }

  function tideState(idx) {
    var sl = state.marine.sea;
    if (!sl || sl[idx] == null) return null;
    return tideFrom(sl, sl[idx], state.marine.vel[idx], idx);
  }

  function computeCore(o) {
    var windSpeed = o.windSpeed == null ? 0 : o.windSpeed;
    var windFrom = o.windFrom == null ? 0 : o.windFrom;
    var windTo = norm360(windFrom + 180);
    var wU = windSpeed * Math.sin(d2r(windTo));
    var wV = windSpeed * Math.cos(d2r(windTo));

    var curKmh = o.curKmh, curDir = o.curDir;
    var hasCurrent = curKmh != null && curDir != null && isFinite(curKmh) && isFinite(curDir);
    var cU = 0, cV = 0;
    if (hasCurrent) {
      var ms = curKmh / 3.6; // km/h → m/s
      cU = ms * Math.sin(d2r(curDir)); // 조류 방향 = 흘러가는 방향
      cV = ms * Math.cos(d2r(curDir));
    }
    var k = o.spangka ? LEEWAY_SPANGKA : LEEWAY_NO_SPANGKA;
    var dU = cU + k * wU, dV = cV + k * wV; // m/s
    var driftMs = Math.sqrt(dU * dU + dV * dV);
    var driftKmh = driftMs * 3.6;
    var driftBearing = bearingOf(dU, dV);
    var heading = windSpeed >= 0.4 ? (o.spangka ? windFrom : windTo) : (driftMs >= 0.08 ? driftBearing : (o.spangka ? windFrom : windTo));
    var rel = norm360(driftBearing - heading);
    var sectorIdx = Math.round(rel / 45) % 8;
    var hasDrift = driftKmh >= 0.3;
    return {
      idx: o.idx,
      realtime: !!o.realtime,
      windSpeed: windSpeed,
      windFrom: windFrom,
      windTo: windTo,
      windGust: o.windGust == null ? null : o.windGust,
      temp: o.temp == null ? null : o.temp,
      curKmh: hasCurrent ? curKmh : null,
      curDir: hasCurrent ? curDir : null,
      hasCurrent: hasCurrent,
      driftKmh: driftKmh,
      driftBearing: driftBearing,
      heading: heading,
      rel: rel,
      sectorIdx: sectorIdx,
      sector: hasDrift ? SECTORS[sectorIdx] : '—',
      hasDrift: hasDrift,
      tide: o.tide || null
    };
  }

  function computeAt(idx, spangka) {
    var w = state.weather, m = state.marine;
    return computeCore({
      idx: idx,
      realtime: false,
      spangka: spangka,
      windSpeed: w.speed[idx] == null ? 0 : w.speed[idx],
      windFrom: w.dir[idx] == null ? 0 : w.dir[idx],
      curKmh: m.vel[idx],
      curDir: m.dir[idx],
      tide: tideState(idx)
    });
  }

  function computeCurrent(spangka) {
    var rt = state.rt;
    if (!rt) return null;
    return computeCore({
      idx: rt.hourlyIdx != null ? rt.hourlyIdx : curIdx(),
      realtime: true,
      spangka: spangka,
      windSpeed: rt.windSpeed == null ? 0 : rt.windSpeed,
      windFrom: rt.windFrom == null ? 0 : rt.windFrom,
      windGust: rt.windGust,
      temp: rt.temp,
      curKmh: rt.curKmh,
      curDir: rt.curDir,
      tide: rt.tide
    });
  }

  function stabilityText(c) {
    if (c.windSpeed < 0.6) return '바람이 거의 없어 뱃머리가 일정하지 않아요';
    if (c.windSpeed < 2.5) return '뱃머리가 일정하지 않아요';
    if (c.windSpeed < 3.5) return '뱃머리가 조금씩 흔들려요';
    return '뱃머리가 비교적 안정적이에요';
  }
  function dirWord16(b) { return COMPASS16[Math.round(norm360(b) / 22.5) % 16]; }
  function dirWord8(b) { return COMPASS8[Math.round(norm360(b) / 45) % 8]; }
  function windName8(from) { return WIND_NAMES8[Math.round(norm360(from) / 45) % 8]; }

  // ---------------------------------------------------------------- render
  function render() {
    if (!state.weather || !state.marine) return;
    var c = (state.realtime && state.rt) ? computeCurrent(state.spangka) : computeAt(curIdx(), state.spangka);
    if (!c) return;
    state.calc = c;
    renderCompass(c);
    renderLiveBar(c);
    renderSheet(c);
    renderOverlay(c);
    renderCards(c);
    updateChipSelection();
  }

  function hm(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  function renderLiveBar(c) {
    if (!liveBadgeEl) return;
    var on = !!state.realtime;
    liveBadgeEl.classList.toggle('forecast', !on);
    liveBadgeTextEl.textContent = on ? '실시간' : '예보';
    var fetched = state.fetchedAt ? hm(state.fetchedAt) : null;
    var meta;
    if (on) {
      var dt = state.rt && state.rt.time ? state.rt.time.slice(11, 16) : null;
      meta = dt ? dt + ' 기준' : '자료 시각 확인 중';
      if (fetched) meta += ' · 조회 ' + fetched;
    } else {
      var dl = DATE_LABELS[state.dateIdx] || (state.dates[state.dateIdx] || '').slice(5);
      meta = dl + ' ' + pad2(state.hour) + ':00 예보';
      if (fetched) meta += ' · 조회 ' + fetched;
    }
    liveMetaEl.textContent = meta;
    nowBtnEl.classList.toggle('active', on);
  }

  function renderCompass(c) {
    compassArrowEl.setAttribute('transform', 'rotate(' + c.windTo.toFixed(1) + ' 50 50)');
    if (c.windSpeed < 0.3) windMainEl.textContent = '바람 거의 없음';
    else windMainEl.textContent = windName8(c.windFrom) + ' ' + c.windSpeed.toFixed(1) + 'm/s';
    if (windSubEl) {
      var gust = (c.realtime && c.windGust != null) ? ' · 돌풍 ' + c.windGust.toFixed(1) + 'm/s' : '';
      windSubEl.textContent = (c.realtime ? '실시간 바람' : '바람 예보') + gust;
    }
  }

  // places the pill centred at local (lcX, lcY) with clamping; returns the placed rect (local coords)
  function placePill(el, lcX, lcY, mapW, mapH, ox, oy) {
    var w = el.offsetWidth, h = el.offsetHeight;
    if (!w) w = 40;
    var sx = clamp(ox + lcX - w / 2, 6, Math.max(6, mapW - w - 6));
    var sy = clamp(oy + lcY - h / 2, 6, Math.max(6, mapH - h - 6));
    el.style.transform = 'translate(' + (sx - ox).toFixed(1) + 'px,' + (sy - oy).toFixed(1) + 'px)';
    return { x0: sx - ox, y0: sy - oy, x1: sx - ox + w, y1: sy - oy + h, w: w, h: h };
  }
  function pillRect(cx, cy, w, h) { return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, w: w, h: h }; }
  function rectHit(a, b, m) { return !(a.x1 + m < b.x0 || b.x1 + m < a.x0 || a.y1 + m < b.y0 || b.y1 + m < a.y0); }
  function rectFits(r, W, H, ox, oy) { return (ox + r.x0 >= 4 && ox + r.x1 <= W - 4 && oy + r.y0 >= 4 && oy + r.y1 <= H - 4); }

  // 지도 위에 떠 있는 버튼·카드(나침반, 항구 선택, 확대·축소, 내 위치, 처음 자리로)는 라벨이 가리지 않게
  function uiRectsLocal() {
    if (!map) return [];
    var box = map.getContainer();
    var base = box.getBoundingClientRect();
    var out = [];
    ['.compass-card', '.top-right', '.zoom-ctrl', '#gpsBtn', '#resetBtn'].forEach(function (sel) {
      var el = box.querySelector(sel);
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      out.push({ x0: r.left - base.left - 4, y0: r.top - base.top - 4, x1: r.right - base.left + 4, y1: r.bottom - base.top + 4, w: r.width + 8, h: r.height + 8 });
    });
    return out;
  }

  function renderOverlay(c) {
    if (!map) return;
    var box = map.getContainer();
    var W = box.clientWidth, H = box.clientHeight;
    var bp = map.project([state.boat.lng, state.boat.lat]);
    var ox = bp.x, oy = bp.y;
    // 라벨 좌표계는 배 중심 기준 → UI 버튼 사각형도 같은 좌표계로 옮겨 비교
    var uiRects = uiRectsLocal().map(function (u) {
      return { x0: u.x0 - ox, y0: u.y0 - oy, x1: u.x1 - ox, y1: u.y1 - oy, w: u.w, h: u.h };
    });

    // boat heading
    boatGraphicEl.style.transform = 'translate(-50%,-50%) rotate(' + c.heading.toFixed(1) + 'deg)';

    var rad = d2r(c.heading), fx = Math.sin(rad), fy = -Math.cos(rad); // forward on screen
    var rx = Math.cos(rad), ry = Math.sin(rad);                         // starboard on screen
    var sideRects = [
      placePill(pBowEl, fx * 80, fy * 80, W, H, ox, oy),
      placePill(pSternEl, -fx * 80, -fy * 80, W, H, ox, oy),
      placePill(pStbdEl, rx * 46, ry * 46, W, H, ox, oy),
      placePill(pPortEl, -rx * 46, -ry * 46, W, H, ox, oy)
    ];

    if (!c.hasDrift) {
      driftArrowEl.style.display = 'none';
      entryRingEl.style.display = 'none';
      driftPillEl.style.display = 'none';
      entryPillEl.style.display = 'none';
      return;
    }
    driftArrowEl.style.display = '';
    entryRingEl.style.display = '';
    driftPillEl.style.display = '';
    entryPillEl.style.display = '';

    var dr = d2r(c.driftBearing), dx = Math.sin(dr), dy = -Math.cos(dr);
    var px = -dy, py = dx; // arrow's right-hand side
    var r0 = 32;
    var len = clamp(54 + c.driftKmh * 16, 54, 142);
    var x1 = dx * r0, y1 = dy * r0;
    var x2 = dx * (r0 + len), y2 = dy * (r0 + len);
    var headLen = 20, headHalf = 12;
    var bx = x2 - dx * (headLen - 2), by = y2 - dy * (headLen - 2);

    setLine(arrowShaftOuterEl, x1, y1, bx, by);
    setLine(arrowShaftEl, x1, y1, bx, by);
    var headD = 'M ' + x2.toFixed(1) + ' ' + y2.toFixed(1) +
      ' L ' + (x2 - dx * headLen + px * headHalf).toFixed(1) + ' ' + (y2 - dy * headLen + py * headHalf).toFixed(1) +
      ' L ' + (x2 - dx * headLen - px * headHalf).toFixed(1) + ' ' + (y2 - dy * headLen - py * headHalf).toFixed(1) + ' Z';
    arrowHeadEl.setAttribute('d', headD);
    arrowHeadOuterEl.setAttribute('d', headD);

    // entry ring sits on the hull edge, in the actual drift direction
    entryRingEl.setAttribute('transform', 'translate(' + (dx * r0).toFixed(1) + ' ' + (dy * r0).toFixed(1) + ')');

    // entry pill: beside the arrow line, as close to the ring as possible without hitting the boat or other labels
    var ew = entryPillEl.offsetWidth || 117, eh = entryPillEl.offsetHeight || 29;
    var tipRect = pillRect(x2, y2, 46, 36);
    var bestE = null, bestEScore = Infinity;
    [16, 52, 88, 124].forEach(function (t) {
      [1, -1].forEach(function (s) {
        var cx = dx * (r0 + t) + px * s * 38, cy = dy * (r0 + t) + py * s * 38;
        var rect = pillRect(cx, cy, ew, eh);
        var sc = t * 0.08;
        if (!rectFits(rect, W, H, ox, oy)) sc += 60;
        if (Math.sqrt(cx * cx + cy * cy) < 66) sc += 100;
        if (rectHit(rect, tipRect, 2)) sc += 30;
        for (var i = 0; i < sideRects.length; i++) { if (rectHit(rect, sideRects[i], 4)) sc += 30; }
        for (var u = 0; u < uiRects.length; u++) { if (rectHit(rect, uiRects[u], 0)) sc += 70; }
        if (sc < bestEScore) { bestEScore = sc; bestE = { x: cx, y: cy }; }
      });
    });
    var eRect = placePill(entryPillEl, bestE.x, bestE.y, W, H, ox, oy);

    // drift pill: beside the arrow tip, preferring a side that is free and higher on screen
    var dw = driftPillEl.offsetWidth || 130, dh = driftPillEl.offsetHeight || 25;
    var bestD = null, bestDScore = Infinity;
    [10, 2].forEach(function (fwd) {
      [1, -1].forEach(function (s) {
        var cx = x2 + dx * fwd + px * s * 36, cy = y2 + dy * fwd + py * s * 36;
        var rect = pillRect(cx, cy, dw, dh);
        var sc = (cy + 600) / 100;
        if (!rectFits(rect, W, H, ox, oy)) sc += 60;
        for (var i = 0; i < sideRects.length; i++) { if (rectHit(rect, sideRects[i], 4)) sc += 30; }
        if (rectHit(rect, eRect, 4)) sc += 30;
        for (var u = 0; u < uiRects.length; u++) { if (rectHit(rect, uiRects[u], 0)) sc += 70; }
        if (sc < bestDScore) { bestDScore = sc; bestD = { x: cx, y: cy }; }
      });
    });
    placePill(driftPillEl, bestD.x, bestD.y, W, H, ox, oy);
  }

  function setLine(el, x1, y1, x2, y2) {
    el.setAttribute('x1', x1.toFixed(1));
    el.setAttribute('y1', y1.toFixed(1));
    el.setAttribute('x2', x2.toFixed(1));
    el.setAttribute('y2', y2.toFixed(1));
  }

  function renderSheet(c) {
    var distKm = haversine(state.port.lat, state.port.lng, state.boat.lat, state.boat.lng) / 1000;
    var parts = [];
    if (c.realtime) {
      var hmNow = state.rt && state.rt.time ? state.rt.time.slice(11, 16) : null;
      parts.push(hmNow ? '지금 ' + hmNow : '지금');
    } else {
      parts.push(pad2(state.hour) + ':00');
    }
    if (c.tide) parts.push(c.tide);
    else parts.push('조류 자료 없음(바람만 반영)');
    parts.push(state.gpsOn ? '내 위치(GPS) 기준' : '내가 옮긴 자리 기준');
    parts.push('항구에서 약 ' + distKm.toFixed(1) + 'km');
    statusLineEl.classList.remove('error');
    statusLineEl.textContent = parts.join(' · ');

    if (c.hasDrift) {
      titleEl.innerHTML = '배가 <span class="dir">' + dirWord16(c.driftBearing) + '쪽</span>으로 흘러가요';
    } else {
      titleEl.textContent = '배가 거의 안 흘러가요';
    }
    var headHtml = c.hasDrift ? '<strong>선진입 ' + c.sector + '</strong>' : '<strong>흐름 거의 없음</strong>';
    subTextEl.innerHTML = headHtml + ' <span class="soft">· ' + stabilityText(c) + '</span>';

    if (c.hasDrift) {
      driftPillEl.textContent = dirWord16(c.driftBearing) + '쪽 시속 ' + c.driftKmh.toFixed(1) + 'km';
      entryPillEl.textContent = '선진입 ' + c.sector;
    }
  }

  function renderCards(c) {
    var noActive = !state.spangka;
    cardNoEl.classList.toggle('active', noActive);
    cardYesEl.classList.toggle('active', !noActive);
    cardNoEl.setAttribute('aria-pressed', noActive ? 'true' : 'false');
    cardYesEl.setAttribute('aria-pressed', noActive ? 'false' : 'true');

    var headNo = c.windSpeed >= 0.4 ? c.windTo : c.driftBearing;   // 스팽카 없음: 선미가 바람을 받음 → 선수 = wind_to
    var headYes = c.windSpeed >= 0.4 ? c.windFrom : c.driftBearing; // 스팽카 있음: 선수 = wind_from
    miniBoat1El.style.transform = 'rotate(' + headNo.toFixed(1) + 'deg)';
    miniBoat2El.style.transform = 'rotate(' + headYes.toFixed(1) + 'deg)';
    var rot = (c.windTo - 90).toFixed(1) + 'deg';
    cardWindArrow1El.style.transform = 'rotate(' + rot + ')';
    cardWindArrow2El.style.transform = 'rotate(' + rot + ')';
  }

  // ---------------------------------------------------------------- chips / date seg
  function buildDateSeg() {
    dateSegEl.innerHTML = '';
    state.dates.forEach(function (d, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = DATE_LABELS[i] || d.slice(5);
      b.dataset.di = i;
      if (i === state.dateIdx) b.classList.add('active');
      dateSegEl.appendChild(b);
    });
  }
  function updateDateSeg() {
    Array.prototype.forEach.call(dateSegEl.children, function (b) {
      b.classList.toggle('active', +b.dataset.di === state.dateIdx);
    });
  }

  function buildChips() {
    chipsEl.innerHTML = '';
    for (var h = 0; h < 24; h++) {
      var c = computeAt(state.dateIdx * 24 + h, state.spangka);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.h = h;
      btn.innerHTML = '<div class="h">' + h + '시</div><div class="s">' + (c.hasDrift ? c.sector : '—') + '</div>';
      chipsEl.appendChild(btn);
    }
    updateChipSelection();
  }
  function updateChipSelection(scroll) {
    var sel = null;
    Array.prototype.forEach.call(chipsEl.children, function (ch) {
      var on = +ch.dataset.h === state.hour;
      ch.classList.toggle('active', on);
      if (on) sel = ch;
    });
    if (sel) {
      var target = sel.offsetLeft - chipsEl.clientWidth / 2 + sel.clientWidth / 2;
      if (scroll === true || Math.abs(chipsEl.scrollLeft - target) > chipsEl.clientWidth * 0.6) {
        chipsEl.scrollTo({ left: target, behavior: scroll === true ? 'smooth' : 'auto' });
      }
    }
  }

  // ---------------------------------------------------------------- flow field (wind arrows)
  var flow = { canvas: null, ctx: null, dpr: 1, W: 0, H: 0, particles: [], last: 0, started: false };

  function respawn(p, randomAge) {
    var x = 20 + Math.random() * Math.max(1, flow.W - 40);
    var y = 20 + Math.random() * Math.max(1, flow.H - 40);
    var ll = map.unproject([x, y]);
    p.lng = ll.lng; p.lat = ll.lat;
    p.life = 4.5 + Math.random() * 4.5;
    p.age = randomAge ? Math.random() * p.life * 0.85 : 0;
  }
  function resetFlowParticles() {
    if (!flow.ctx || !flow.W) return;
    var target = Math.max(30, Math.round(flow.W * flow.H / 1900));
    flow.particles = [];
    for (var i = 0; i < target; i++) {
      var p = { lng: 0, lat: 0, age: 0, life: 5 };
      respawn(p, true);
      flow.particles.push(p);
    }
  }
  function setupCanvas() {
    var el = $id('flowCanvas');
    if (!el || !map) return;
    var box = map.getContainer();
    var W = box.clientWidth, H = box.clientHeight;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    flow.canvas = el;
    flow.ctx = el.getContext('2d');
    flow.dpr = dpr; flow.W = W; flow.H = H;
    el.width = Math.round(W * dpr);
    el.height = Math.round(H * dpr);
    flow.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    resetFlowParticles();
  }

  function windUVAt(grid, lat, lng, idx) {
    var ti = (lat - grid.lats[0]) / GRID_DLAT;
    var tj = (lng - grid.lons[0]) / GRID_DLON;
    var i0 = clamp(Math.floor(ti), 0, GRID_N - 2);
    var j0 = clamp(Math.floor(tj), 0, GRID_N - 2);
    var fi = clamp(ti - i0, 0, 1);
    var fj = clamp(tj - j0, 0, 1);
    var c00 = grid.cells[i0 * GRID_N + j0], c01 = grid.cells[i0 * GRID_N + j0 + 1];
    var c10 = grid.cells[(i0 + 1) * GRID_N + j0], c11 = grid.cells[(i0 + 1) * GRID_N + j0 + 1];
    var u = (c00.u[idx] * (1 - fj) + c01.u[idx] * fj) * (1 - fi) + (c10.u[idx] * (1 - fj) + c11.u[idx] * fj) * fi;
    var v = (c00.v[idx] * (1 - fj) + c01.v[idx] * fj) * (1 - fi) + (c10.v[idx] * (1 - fj) + c11.v[idx] * fj) * fi;
    return { u: u, v: v };
  }

  function drawFlowArrow(ctx, x, y, u, v, sp, alpha) {
    if (alpha <= 0.01) return;
    var ang = Math.atan2(-v, u);
    var t = clamp(sp / 8, 0, 1);
    var r = Math.round(104 + (255 - 104) * t);
    var g = Math.round(224 + (214 - 224) * t);
    var b = Math.round(142 + (90 - 142) * t);
    var len = 9 + Math.min(sp, 12) * 1.65;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.globalAlpha = alpha * 0.95;
    ctx.strokeStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
    ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.lineTo(len * 0.16, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(len * 0.55, 0);
    ctx.lineTo(len * 0.12, -len * 0.30);
    ctx.lineTo(len * 0.12, len * 0.30);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawFlow(now) {
    if (!flow.ctx) return;
    var dt = flow.last ? Math.min(0.05, Math.max(0.001, (now - flow.last) / 1000)) : 0.016;
    flow.last = now;
    var ctx = flow.ctx, W = flow.W, H = flow.H;
    ctx.clearRect(0, 0, W, H);
    if (!state.grid || !state.weather) return;
    var idx = curIdx();
    var gridLen = state.grid.cells[0].u.length;
    if (idx >= gridLen) idx = gridLen - 1;
    var worldSize = 512 * Math.pow(2, map.getZoom());
    var mPerPx = 40075016.686 * Math.cos(d2r(state.boat.lat)) / worldSize;
    var list = flow.particles;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var w = windUVAt(state.grid, p.lat, p.lng, idx);
      var sp = Math.sqrt(w.u * w.u + w.v * w.v);
      if (sp > 0.08) {
        var pxSpeed = Math.min(sp * 5.4, 46);
        var distM = pxSpeed * dt * mPerPx;
        p.lat += (w.v / sp) * distM / 110574;
        p.lng += (w.u / sp) * distM / (111320 * Math.cos(d2r(p.lat)));
      } else {
        p.age += dt * 2.5; // 약한 바람 곳은 빨리 사라지게
      }
      p.age += dt;
      var pt = map.project([p.lng, p.lat]);
      if (p.age > p.life || pt.x < -30 || pt.x > W + 30 || pt.y < -30 || pt.y > H + 30) {
        respawn(p, false);
        continue;
      }
      var a = Math.min(1, p.age / 0.6, (p.life - p.age) / 0.9);
      drawFlowArrow(ctx, pt.x, pt.y, w.u, w.v, sp, a);
    }
  }

  function flowLoop(now) {
    drawFlow(now);
    requestAnimationFrame(flowLoop);
  }

  // ---------------------------------------------------------------- positioning
  function positionBoat() {
    if (!map || !anchorEl) return;
    var p = map.project([state.boat.lng, state.boat.lat]);
    anchorEl.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px)';
  }
  function positionPort() {
    if (!map || !portAnchorEl) return;
    var p = map.project([state.port.lng, state.port.lat]);
    portAnchorEl.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) translate(-50%,-50%)';
  }
  var overlayScheduled = false;
  function scheduleOverlay() {
    if (overlayScheduled) return;
    overlayScheduled = true;
    requestAnimationFrame(function () {
      overlayScheduled = false;
      if (state.calc) renderOverlay(state.calc);
    });
  }

  // ---------------------------------------------------------------- interactions
  function hideHint() {
    if (hintEl && !hintEl.classList.contains('gone')) hintEl.classList.add('gone');
  }

  function setDate(di) {
    if (di < 0 || di >= state.dates.length) return;
    state.realtime = false;
    state.dateIdx = di;
    updateDateSeg();
    buildChips();
    render();
    updateChipSelection(true);
  }
  function setHour(h, fromPlay) {
    state.realtime = false;
    state.hour = clamp(h, 0, 23);
    render();
    updateChipSelection(!fromPlay);
  }
  function stopPlaying() {
    if (!state.playing) return;
    state.playing = false;
    playIconEl.style.display = '';
    pauseIconEl.style.display = 'none';
    clearInterval(playTimer);
  }
  var playTimer = null;
  function togglePlaying() {
    if (state.playing) { stopPlaying(); return; }
    hideHint();
    if (state.realtime) { state.realtime = false; render(); }
    state.playing = true;
    playIconEl.style.display = 'none';
    pauseIconEl.style.display = '';
    playTimer = setInterval(function () {
      state.hour = (state.hour + 1) % 24;
      render();
      updateChipSelection(true);
    }, 1100);
  }

  // 지금(실시간)으로 돌아가기 + 수동 새로고침
  function goNow(forceRefresh) {
    hideHint();
    stopPlaying();
    state.realtime = true;
    if (state.rt) syncNowSelection();
    updateDateSeg();
    buildChips();
    render();
    updateChipSelection(true);
    if (forceRefresh !== false) loadData();
  }

  var toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 3200);
  }

  // GPS 실시간 추적 (내 위치 따라가기)
  var gpsWatchId = null;
  var gpsLastFetch = null;
  function setGpsLabel() {
    if (!gpsBtnEl) return;
    gpsBtnEl.classList.toggle('active', !!state.gpsOn);
    gpsBtnEl.setAttribute('aria-pressed', state.gpsOn ? 'true' : 'false');
    gpsBtnEl.textContent = state.gpsOn ? '📍 내 위치 켜짐' : '📍 내 위치';
  }
  function stopGps() {
    if (gpsWatchId != null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(gpsWatchId); } catch (e) {}
    }
    gpsWatchId = null;
    gpsLastFetch = null;
    state.gpsOn = false;
    setGpsLabel();
  }
  function startGps() {
    if (!('geolocation' in navigator) || !navigator.geolocation) {
      toast('이 브라우저는 위치 기능을 지원하지 않아요');
      return;
    }
    state.gpsOn = true;
    setGpsLabel();
    toast('내 위치를 따라가요. 위치 권한을 허용해 주세요');
    try {
      gpsWatchId = navigator.geolocation.watchPosition(function (pos) {
        if (!state.gpsOn) return;
        var lat = pos.coords.latitude, lng = pos.coords.longitude;
        state.boat = { lat: lat, lng: lng };
        positionBoat();
        if (map) {
          var p = map.project([lng, lat]);
          var box = map.getContainer();
          if (p.x < 40 || p.x > box.clientWidth - 40 || p.y < 40 || p.y > box.clientHeight - 40) {
            map.easeTo({ center: [lng, lat], duration: 600 });
          }
        }
        if (state.calc) renderSheet(state.calc);
        var moved = gpsLastFetch ? haversine(gpsLastFetch.lat, gpsLastFetch.lng, lat, lng) : Infinity;
        if (!gpsLastFetch || moved >= 250) {
          gpsLastFetch = { lat: lat, lng: lng };
          loadData();
        }
      }, function (err) {
        var msg = '위치를 가져오지 못했어요';
        if (err && err.code === 1) msg = '위치 권한이 거부됐어요. 브라우저 설정에서 위치를 허용해 주세요';
        else if (err && err.code === 2) msg = '지금 위치를 찾을 수 없어요';
        else if (err && err.code === 3) msg = '위치 확인 시간이 너무 오래 걸려요. 다시 눌러 주세요';
        stopGps();
        toast(msg);
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    } catch (e) {
      stopGps();
      toast('위치 추적을 시작하지 못했어요');
    }
  }

  // boat dragging
  var dragState = null;
  function bindBoatDrag() {
    boatGraphicEl.addEventListener('pointerdown', function (e) {
      if (!map) return;
      e.preventDefault();
      e.stopPropagation();
      hideHint();
      stopPlaying();
      map.dragPan.disable();
      boatGraphicEl.classList.add('dragging');
      try { boatGraphicEl.setPointerCapture(e.pointerId); } catch (err) {}
      dragState = { id: e.pointerId };
    });
    boatGraphicEl.addEventListener('pointermove', function (e) {
      if (!dragState || e.pointerId !== dragState.id || !map) return;
      var rect = map.getContainer().getBoundingClientRect();
      var ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
      state.boat = { lat: ll.lat, lng: ll.lng };
      positionBoat();
      if (state.calc) renderSheet(state.calc);
    });
    function endDrag(e) {
      if (!dragState) return;
      dragState = null;
      boatGraphicEl.classList.remove('dragging');
      if (map) map.dragPan.enable();
      if (e && e.type === 'pointercancel') { /* 위치는 유지 */ }
      scheduleOverlay();
      loadData();
    }
    boatGraphicEl.addEventListener('pointerup', endDrag);
    boatGraphicEl.addEventListener('pointercancel', endDrag);
  }

  // ---------------------------------------------------------------- modals
  var modalDateIdx = 0;

  function openModal(kind) {
    modalEl.hidden = false;
    if (kind === 'hourly') {
      modalTitleEl.textContent = '시간별로 보기';
      modalDateIdx = state.dateIdx;
      renderHourlyModal();
    } else {
      modalTitleEl.textContent = '이 자료는 뭔가요?';
      modalBodyEl.innerHTML = infoHTML();
    }
  }
  function closeModal() { modalEl.hidden = true; }

  function renderHourlyModal() {
    var seg = '<div class="m-date-seg" id="mDateSeg">';
    state.dates.forEach(function (d, i) {
      seg += '<button type="button" data-di="' + i + '" class="' + (i === modalDateIdx ? 'active' : '') + '">' + (DATE_LABELS[i] || d.slice(5)) + '</button>';
    });
    seg += '</div>';
    var html = seg + '<table class="hourly-table"><thead><tr><th>시각</th><th>바람</th><th>조류</th><th>배 이동</th><th>선진입</th></tr></thead><tbody>';
    for (var h = 0; h < 24; h++) {
      var c = computeAt(modalDateIdx * 24 + h, state.spangka);
      var isSel = (modalDateIdx === state.dateIdx && h === state.hour);
      var windTxt = c.windSpeed < 0.3 ? '<span class="dim">거의 없음</span>' : windName8(c.windFrom) + ' ' + c.windSpeed.toFixed(1) + 'm/s';
      var curTxt = c.hasCurrent ? dirWord8(c.curDir) + ' ' + c.curKmh.toFixed(1) + 'km/h' : '<span class="dim">자료 없음</span>';
      var driftTxt = c.hasDrift ? dirWord8(c.driftBearing) + ' ' + c.driftKmh.toFixed(1) + 'km/h' : '<span class="dim">거의 없음</span>';
      var secTxt = c.hasDrift ? c.sector : '—';
      html += '<tr data-h="' + h + '" class="' + (isSel ? 'selected' : '') + '">' +
        '<td>' + pad2(h) + '시</td>' +
        '<td>' + windTxt + '</td>' +
        '<td>' + curTxt + '</td>' +
        '<td>' + driftTxt + '</td>' +
        '<td class="sector">' + secTxt + '</td>' +
        '</tr>';
    }
    html += '</tbody></table>';
    modalBodyEl.innerHTML = html;

    var segEl = $id('mDateSeg');
    if (segEl) {
      segEl.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-di]');
        if (!b) return;
        modalDateIdx = +b.dataset.di;
        renderHourlyModal();
      });
    }
    var tbody = modalBodyEl.querySelector('tbody');
    if (tbody) {
      tbody.addEventListener('click', function (e) {
        var tr = e.target.closest('tr[data-h]');
        if (!tr) return;
        state.dateIdx = clamp(modalDateIdx, 0, state.dates.length - 1);
        state.hour = +tr.dataset.h;
        stopPlaying();
        updateDateSeg();
        buildChips();
        render();
        updateChipSelection(true);
        closeModal();
      });
    }
  }

  function infoHTML() {
    return '' +
      '<div class="info-block">' +
        '<h3>실시간(지금) 모드</h3>' +
        '<p>앱을 열면 바로 <b>실시간 모드</b>로 시작해요. Open-Meteo의 15분 간격 갱신 수치모델 <b>current</b> 자료(바람·돌풍·기온·조류·파고·해수면)를 받아 지금 시각 기준으로 계산합니다. 실시간 모드에서는 10분마다 자동으로 다시 불러오고, 다른 날짜·시간을 보다가도 <b>지금</b> 버튼 한 번으로 바로 돌아와요.</p>' +
        '<div class="warn">실시간 모드는 Open-Meteo의 15분 간격 갱신 수치모델 <b>current</b> 자료를 쓰며, 국립해양조사원·기상청 부이 실측 관측값(개인 API 키 필요)이 <b>아닙니다</b>.</div>' +
      '</div>' +
      '<div class="info-block">' +
        '<h3>바람</h3>' +
        '<p>Open-Meteo 날씨 예보의 지상 10m 바람을 씁니다. “동풍 5.8m/s”는 동쪽에서 서쪽으로 부는 바람이란 뜻이고, 나침반 화살표는 바람이 <b>불어가는 쪽</b>을 가리킵니다.</p>' +
      '</div>' +
      '<div class="info-block">' +
        '<h3>조류 · 물때</h3>' +
        '<p>Open-Meteo 해양 예보(프랑스 기상청 모델, 약 8km 격자)의 조류 속도(km/h)와 방향을 씁니다. 조류 방향은 <b>흘러가는 쪽</b> 기준입니다(0°=북, 90°=동).</p>' +
        '<p>들물 / 썰물 / 정조는 같은 예보의 해수면 높이 변화(상승·하강·고조·저조 무렵)로 <b>추정</b>한 값이에요. 실제 국립해양조사원 조석표와는 조금 다를 수 있어요.</p>' +
      '</div>' +
      '<div class="info-block">' +
        '<h3>표류와 선진입 계산</h3>' +
        '<div class="formula">표류(불어가는 방향) = 조류 + k × 바람<br>' +
        '· 스팽카 없음 k = 0.03<br>· 스팽카 있음 k = 0.022<br>' +
        '· 뱃머리: 스팽카 없음 → 바람 불어가는 쪽 / 스팽카 있음 → 바람 불어오는 쪽<br>' +
        '· 선진입: 표류 방향이 뱃머리 기준 8방위(선수·우현 선수·우현…) 중 어디인지</div>' +
        '<p>바로 그 자리의 조류와 바람이 함께 미는 방향을 계산해 배가 흘러가는 쪽과 선진입 위치를 보여 줍니다. 바람이 2.5m/s보다 약하면 뱃머리가 잘 정해지지 않아 흔들린다고 표시해요.</p>' +
      '</div>' +
      '<div class="info-block">' +
        '<h3>한계</h3>' +
        '<div class="warn">이 값은 <b>예보로 계산한 참고값</b>이에요. 실제 배는 선장의 스러스터·배질, 바닥 지형, 국지 조류, 조석에 따라 다르게 흘러요. 연안은 8km 격자라 특히 부정확할 수 있고, 항해·안전운항용이 아니에요.</div>' +
      '</div>' +
      '<div class="info-block">' +
        '<h3>자료 출처</h3>' +
        '<ul>' +
          '<li><a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener">Open-Meteo Weather API</a> · <a href="https://open-meteo.com/en/docs/marine-weather-api" target="_blank" rel="noopener">Marine API</a></li>' +
          '<li>지도: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> (© OpenMapTiles © OpenStreetMap contributors)</li>' +
        '</ul>' +
      '</div>';
  }

  // ---------------------------------------------------------------- init
  function applyParams() {
    var q;
    try { q = new URLSearchParams(window.location.search); } catch (e) { return; }
    if (q.get('embed') === '1' || q.get('embed') === 'true') document.body.classList.add('embed');
    var lat = parseFloat(q.get('lat')), lng = parseFloat(q.get('lon'));
    var name = (q.get('name') || '').trim();
    if (isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      PORTS = PORTS.filter(function (p) { return p.id !== 'custom'; });
      var custom = { id: 'custom', name: name || '전달받은 위치', lat: lat, lng: lng, boat: { lat: lat, lng: lng } };
      PORTS.push(custom);
      state.port = custom;
      state.boat = { lat: lat, lng: lng };
    }
  }

  function fillPortSelect() {
    portSelectEl.innerHTML = '';
    PORTS.forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      portSelectEl.appendChild(o);
    });
    portSelectEl.value = state.port.id;
  }

  function bindUI() {
    portSelectEl.addEventListener('change', function () {
      var p = null;
      PORTS.forEach(function (x) { if (x.id === portSelectEl.value) p = x; });
      if (!p) return;
      hideHint();
      stopPlaying();
      state.port = p;
      state.boat = { lat: p.boat.lat, lng: p.boat.lng };
      state.dateIdx = 0;
      portTagEl.textContent = p.name;
      if (map) map.flyTo({ center: [p.boat.lng, p.boat.lat], zoom: 9.6, speed: 1.2, essential: true });
      positionPort(); positionBoat();
      loadData();
    });

    dateSegEl.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-di]');
      if (!b) return;
      hideHint();
      stopPlaying();
      setDate(+b.dataset.di);
    });

    chipsEl.addEventListener('click', function (e) {
      var ch = e.target.closest('.chip');
      if (!ch) return;
      hideHint();
      stopPlaying();
      setHour(+ch.dataset.h);
    });

    playBtnEl.addEventListener('click', togglePlaying);

    cardNoEl.addEventListener('click', function () { hideHint(); stopPlaying(); state.spangka = false; buildChips(); render(); });
    cardYesEl.addEventListener('click', function () { hideHint(); stopPlaying(); state.spangka = true; buildChips(); render(); });

    $id('resetBtn').addEventListener('click', function () {
      hideHint();
      stopPlaying();
      state.port = PORTS.filter(function (p) { return p.id === state.port.id; })[0] || PORTS[0];
      state.boat = { lat: state.port.boat.lat, lng: state.port.boat.lng };
      if (map) map.easeTo({ center: [state.boat.lng, state.boat.lat], zoom: Math.max(map.getZoom(), 9.6), duration: 500 });
      positionBoat();
      loadData();
    });

    $id('zoomIn').addEventListener('click', function () { if (map) map.zoomIn({ duration: 200 }); });
    $id('zoomOut').addEventListener('click', function () { if (map) map.zoomOut({ duration: 200 }); });

    $id('openHourly').addEventListener('click', function () { hideHint(); stopPlaying(); openModal('hourly'); });
    $id('openInfo').addEventListener('click', function () { hideHint(); stopPlaying(); openModal('info'); });
    modalEl.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) closeModal();
    });

    nowBtnEl.addEventListener('click', function () { goNow(true); });
    refreshBtnEl.addEventListener('click', function () { hideHint(); loadData(); });
    gpsBtnEl.addEventListener('click', function () {
      if (state.gpsOn) { stopGps(); toast('내 위치 추적을 껐어요'); }
      else startGps();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modalEl.hidden) closeModal(); });

    statusLineEl.addEventListener('click', function () {
      if (state.loadError) loadData();
    });
  }

  function boot() {
    anchorEl = $id('anchor');
    portAnchorEl = $id('portAnchor');
    boatGraphicEl = $id('boatGraphic');
    arrowSvgEl = $id('arrowSvg');
    driftArrowEl = $id('driftArrow');
    entryRingEl = $id('entryRing');
    arrowShaftEl = $id('arrowShaft');
    arrowShaftOuterEl = $id('arrowShaftOuter');
    arrowHeadEl = $id('arrowHead');
    arrowHeadOuterEl = $id('arrowHeadOuter');
    pBowEl = $id('pBow'); pStbdEl = $id('pStbd'); pPortEl = $id('pPort'); pSternEl = $id('pStern');
    driftPillEl = $id('driftPill'); entryPillEl = $id('entryPill');
    compassArrowEl = $id('compassArrow');
    windMainEl = $id('windMain');
    titleEl = $id('title'); subTextEl = $id('subText'); statusLineEl = $id('statusLine');
    portSelectEl = $id('portSelect'); portTagEl = $id('portTag'); dateSegEl = $id('dateSeg');
    chipsEl = $id('chips'); playBtnEl = $id('playBtn'); playIconEl = $id('playIcon'); pauseIconEl = $id('pauseIcon');
    cardNoEl = $id('cardNo'); cardYesEl = $id('cardYes');
    miniBoat1El = $id('miniBoat1'); miniBoat2El = $id('miniBoat2');
    cardWindArrow1El = $id('cardWindArrow1'); cardWindArrow2El = $id('cardWindArrow2');
    modalEl = $id('modal'); modalTitleEl = $id('modalTitle'); modalBodyEl = $id('modalBody');
    hintEl = $id('hint');
    liveBadgeEl = $id('liveBadge'); liveBadgeTextEl = $id('liveBadgeText'); liveMetaEl = $id('liveMeta');
    nowBtnEl = $id('nowBtn'); refreshBtnEl = $id('refreshBtn'); gpsBtnEl = $id('gpsBtn');
    toastEl = $id('toast'); windSubEl = $id('windSub');

    applyParams();
    fillPortSelect();
    portTagEl.textContent = state.port.name;
    bindUI();
    bindBoatDrag();
    setGpsLabel();

    if (!initMap()) return;

    positionBoat();
    positionPort();
    setupCanvas();
    requestAnimationFrame(flowLoop);

    var ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(function () {
        if (!map) return;
        map.resize();
        setupCanvas();
        if (state.calc) renderOverlay(state.calc);
      });
      ro.observe(map.getContainer());
    } else {
      window.addEventListener('resize', function () {
        if (!map) return;
        map.resize(); setupCanvas();
        if (state.calc) renderOverlay(state.calc);
      });
    }

    // map ready → first data
    map.once('load', function () {
      positionBoat();
      positionPort();
      setupCanvas();
    });
    loadData();

    // 실시간 모드 10분 자동 갱신 (탭이 백그라운드면 건너뜀)
    setInterval(function () {
      if (state.realtime && !document.hidden && !state.loading) loadData();
    }, 10 * 60 * 1000);
    // 탭을 다시 열면 실시간 모드일 때 즉시 갱신
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.realtime) loadData();
    });

    setTimeout(hideHint, 7000);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
