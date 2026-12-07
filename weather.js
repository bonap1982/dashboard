// =====================================================================
// weather.js — ② 날씨 위젯
// 데이터: Open-Meteo (API 키 필요 없음, 브라우저에서 바로 호출 가능)
//   · 날씨: api.open-meteo.com (현재 기온·날씨, 오늘 최고/최저, 3일 예보)
//   · 지역 검색: geocoding-api.open-meteo.com
// 실패하면 마지막으로 성공한 데이터와 그 시각을 보여줍니다.
// =====================================================================

(() => {
  const { h, $ } = App;
  const REFRESH_MS = (CONFIG.weather.refreshMinutes || 30) * 60 * 1000;
  let timer = null;

  // 현재 선택된 지역 (화면에서 바꾼 값 → 없으면 config.js 기본값)
  function getLoc() {
    return Store.get("weather.loc", null) || {
      name: CONFIG.weather.cityName, lat: CONFIG.weather.latitude, lon: CONFIG.weather.longitude,
    };
  }

  // 날씨 코드(WMO 표준) → [아이콘, 한글 설명]
  function wmo(code, isDay = 1) {
    const map = {
      0: [isDay ? "☀️" : "🌙", "맑음"], 1: [isDay ? "🌤️" : "🌙", "대체로 맑음"], 2: ["⛅", "구름 조금"], 3: ["☁️", "흐림"],
      45: ["🌫️", "안개"], 48: ["🌫️", "짙은 안개"],
      51: ["🌦️", "약한 이슬비"], 53: ["🌦️", "이슬비"], 55: ["🌧️", "강한 이슬비"], 56: ["🌧️", "어는 이슬비"], 57: ["🌧️", "어는 이슬비"],
      61: ["🌦️", "약한 비"], 63: ["🌧️", "비"], 65: ["🌧️", "강한 비"], 66: ["🌧️", "어는 비"], 67: ["🌧️", "어는 비"],
      71: ["🌨️", "약한 눈"], 73: ["🌨️", "눈"], 75: ["❄️", "많은 눈"], 77: ["🌨️", "싸락눈"],
      80: ["🌦️", "소나기"], 81: ["🌧️", "소나기"], 82: ["⛈️", "강한 소나기"], 85: ["🌨️", "눈 소나기"], 86: ["❄️", "강한 눈 소나기"],
      95: ["⛈️", "뇌우"], 96: ["⛈️", "우박 동반 뇌우"], 99: ["⛈️", "강한 우박 뇌우"],
    };
    return map[code] || ["🌡️", "알 수 없음"];
  }

  async function getJSON(url) {
    const res = await App.fetchWithTimeout(url, 12000);
    return res.json();
  }

  // 데이터 불러오기
  async function load() {
    const btn = $("#weatherRefresh");
    btn.classList.add("spin");
    const L = getLoc();
    const q = `latitude=${L.lat}&longitude=${L.lon}&timezone=auto`;
    // 필요한 것만 요청: 현재 기온·날씨, 일별 최고/최저·날씨
    const fUrl = "https://api.open-meteo.com/v1/forecast?" + q +
      "&current=temperature_2m,weather_code,is_day" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4";

    let fc = null;
    try { fc = await getJSON(fUrl); } catch (err) { console.warn("날씨 불러오기 실패:", err); }
    const cache = Store.get("cache.weather", null);
    const sameLoc = cache && cache.loc && cache.loc.lat === L.lat && cache.loc.lon === L.lon;

    if (fc) {
      const data = { fc, loc: L, time: Date.now() };
      Store.set("cache.weather", data);
      render(data);
    } else if (sameLoc) {
      render(cache, `데이터를 불러오지 못했습니다 · 마지막 성공 ${App.fmtDateTime(cache.time)} 값 표시`);
    } else {
      const body = $("#weatherBody");
      body.innerHTML = "";
      body.append(h("p", { class: "status err", text: "데이터를 불러오지 못했습니다. 인터넷 연결을 확인하고 ↻ 를 눌러 주세요." }));
    }
    btn.classList.remove("spin");
  }

  // 화면 그리기
  function render(data, errMsg) {
    const body = $("#weatherBody");
    body.innerHTML = "";
    $("#weatherCity").textContent = data.loc.name;
    const c = data.fc.current;
    const d = data.fc.daily;
    const [icon, desc] = wmo(c.weather_code, c.is_day);


    body.append(h("div", { class: "wx-now" },
      h("div", { class: "wx-icon", text: icon }),
      h("div", null,
        h("div", { class: "wx-temp num", text: `${Math.round(c.temperature_2m)}°` }),
        h("div", { class: "wx-desc", text: `${desc} · 최고 ${Math.round(d.temperature_2m_max[0])}° / 최저 ${Math.round(d.temperature_2m_min[0])}°` }))));


    // 향후 3일 예보 (내일부터)
    const fc = h("div", { class: "wx-fc" });
    for (let i = 1; i <= 3; i++) {
      const k = d.time[i];
      const [fi, fd] = wmo(d.weather_code[i]);
      const [, m, dd] = k.split("-").map(Number);
      fc.append(h("div", { class: "wx-day", title: fd },
        h("div", { text: `${m}/${dd} (${App.WEEK_KO[App.weekday(k)]})` }),
        h("div", { class: "ic", text: fi }),
        h("div", { class: "num" }, h("span", { class: "hi", text: `${Math.round(d.temperature_2m_max[i])}°` }), " / ",
          h("span", { class: "lo", text: `${Math.round(d.temperature_2m_min[i])}°` }))));
    }
    body.append(fc);

    // 상태 줄: 마지막 업데이트 시각
    body.append(h("p", { class: "status" + (errMsg ? " err" : "") },
      errMsg || `업데이트 ${App.fmtDateTime(data.time)} · ${CONFIG.weather.refreshMinutes}분마다 자동 갱신`));
  }

  // 지역 변경 창 (도시 이름으로 검색)
  function openLocation() {
    const input = h("input", { type: "search", placeholder: "도시 이름 (예: 서울, 광양, Jakarta)" });
    const results = h("div", { class: "loc-results" });
    const search = async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      results.innerHTML = "";
      results.append(h("p", { class: "muted small", text: "검색 중…" }));
      try {
        const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=ko`);
        results.innerHTML = "";
        (j.results || []).forEach((r) => {
          const label = [r.name, r.admin1, r.country].filter(Boolean).join(", ");
          results.append(h("button", { class: "btn", type: "button", text: label, onclick: () => {
            Store.set("weather.loc", { name: r.name, lat: +r.latitude.toFixed(4), lon: +r.longitude.toFixed(4) });
            App.closeModal();
            App.toast(`지역을 '${r.name}'(으)로 바꿨습니다`);
            load();
          } }));
        });
        if (!j.results || !j.results.length) results.append(h("p", { class: "muted small", text: "검색 결과가 없습니다." }));
      } catch {
        results.innerHTML = "";
        results.append(h("p", { class: "status err", text: "검색하지 못했습니다. 잠시 후 다시 시도해 주세요." }));
      }
    };
    const form = h("form", { class: "inline-form", onsubmit: search }, input, h("button", { class: "btn primary", type: "submit", text: "검색" }));
    App.openModal("날씨 지역 변경", h("div", null,
      h("p", { class: "muted small", text: `현재: ${getLoc().name} · 기본값(config.js): ${CONFIG.weather.cityName}` }),
      form, results,
      h("div", { class: "form-actions" },
        h("button", { class: "btn", type: "button", text: `기본값(${CONFIG.weather.cityName})으로`, onclick: () => {
          Store.remove("weather.loc"); App.closeModal(); load();
        } }))));
  }

  App.register("weather", {
    init() {
      const cache = Store.get("cache.weather", null);
      if (cache && cache.fc) render(cache); // 저장된 값 먼저 보여주고
      load();                               // 새 값 요청
      $("#weatherRefresh").addEventListener("click", load);
      $("#weatherLocBtn").addEventListener("click", openLocation);
      timer = setInterval(load, REFRESH_MS);
      // 화면을 다시 켰을 때 오래된 데이터면 새로고침
      App.on("resume", () => {
        const c = Store.get("cache.weather", null);
        if (!c || Date.now() - c.time > REFRESH_MS) load();
      });
    },
  });
})();
