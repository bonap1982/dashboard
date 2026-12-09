// =====================================================================
// sync.js — 기기 간 동기화 (PC·휴대폰의 할 일·개인 기념일을 같게 유지)
//   · 저장소: 내 Cloudflare 서버(worker.js)의 /sync
//   · 필요한 것: 서버 주소(config.js proxyUrl 또는 ⚙ 설정) + 동기화 비밀번호(⚙ 설정, 기기마다 한 번 입력)
//   · 언제: 페이지를 열 때, 화면으로 돌아올 때, 1분마다, 할 일을 바꾼 직후
//   · 합치는 방법: 항목(할 일 하나하나)마다 "가장 나중에 바뀐 것"을 남기고, 지운 항목은 지운 기록으로 처리
//     → 두 기기에서 동시에 고쳐도 서로 덮어써서 사라지지 않음
// =====================================================================

(() => {
  const { h } = App;
  const KEYS = ["todos", "doodle.personal", "ddays", "links", "portfolio", "invest.rules", "invest.pension", "invest.realestate", "invest.state", "invest.trades", "invest.stoplog"];      // 동기화할 저장 항목
  const TOMB_DAYS = 60;                           // 지운 기록 보관 기간
  const rawSet = Store.set.bind(Store);           // 동기화 표시 없이 저장할 때 쓰는 원래 저장 함수
  let timer = null, busy = false, again = false;

  const server = () => App.serverUrl();
  const key = () => Store.get("sync.key", "");
  const enabled = () => !!(server() && key());
  const tombs = () => Store.get("sync.deleted", {});   // { todos: { id: 지운시각 }, ... }

  // ─────────────────────────────────────────────────────────────
  // 1. 저장할 때마다 "언제 바뀌었는지" 기록 (Store.set 감싸기)
  // ─────────────────────────────────────────────────────────────
  const strip = (o) => { const { updated, ...rest } = o || {}; return JSON.stringify(rest); };
  Store.set = function (k, value) {
    if (KEYS.includes(k) && Array.isArray(value)) {
      const now = Date.now();
      const prev = new Map((Store.get(k, []) || []).map((x) => [x.id, x]));
      value.forEach((x) => {
        if (!x || !x.id) return;
        const p = prev.get(x.id);
        if (!p || strip(p) !== strip(x)) x.updated = now; // 새로 생겼거나 내용이 바뀐 항목
        else if (p.updated && !x.updated) x.updated = p.updated;
        prev.delete(x.id);
      });
      if (prev.size) {                                   // 목록에서 사라진 항목 = 지움
        const t = tombs();
        t[k] = t[k] || {};
        prev.forEach((_, id) => { t[k][id] = now; });
        rawSet("sync.deleted", t);
      }
      const ok = rawSet(k, value);
      if (enabled()) schedule(1200);                     // 바꾼 직후 잠시 뒤 서버로 보내기
      return ok;
    }
    return rawSet(k, value);
  };

  // ─────────────────────────────────────────────────────────────
  // 2. 합치기
  // ─────────────────────────────────────────────────────────────
  function mergeList(a, b, del) {
    const map = new Map();
    [...(a || []), ...(b || [])].forEach((x) => {
      if (!x || !x.id) return;
      const cur = map.get(x.id);
      if (!cur || (x.updated || 0) > (cur.updated || 0)) map.set(x.id, x);
    });
    return [...map.values()].filter((x) => !(del[x.id] >= (x.updated || 0)));
  }
  function mergeTombs(a, b) {
    const out = {}, cut = Date.now() - TOMB_DAYS * 864e5;
    KEYS.forEach((k) => {
      out[k] = {};
      [a[k] || {}, b[k] || {}].forEach((t) => Object.entries(t).forEach(([id, ts]) => {
        if (ts > cut && ts > (out[k][id] || 0)) out[k][id] = ts;
      }));
    });
    return out;
  }
  const localDoc = () => ({ lists: Object.fromEntries(KEYS.map((k) => [k, Store.get(k, [])])), deleted: tombs() });
  function merge(local, remote) {
    const deleted = mergeTombs(local.deleted || {}, (remote && remote.deleted) || {});
    const lists = {};
    KEYS.forEach((k) => { lists[k] = mergeList(local.lists[k], remote && remote.lists && remote.lists[k], deleted[k] || {}); });
    return { lists, deleted };
  }
  // 비교용: 순서와 무관하게 같은 내용인지
  const sig = (doc) => JSON.stringify(KEYS.map((k) => (doc.lists[k] || []).map((x) => JSON.stringify(x)).sort()));

  // ─────────────────────────────────────────────────────────────
  // 3. 서버와 주고받기
  // ─────────────────────────────────────────────────────────────
  async function call(method, body) {
    const res = await App.fetchWithTimeout(server() + "/sync", 15000, {
      okOnly: false, method, headers: { "Content-Type": "application/json", "X-Sync-Key": key() },
      body: body ? JSON.stringify(body) : undefined,
    });
    let j = {};
    try { j = await res.json(); } catch {}
    if (res.status === 409) { const e = new Error("conflict"); e.conflict = true; throw e; }
    if (!res.ok) throw new Error(j.error || "HTTP " + res.status);
    return j;
  }

  async function syncNow() {
    if (!enabled()) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      for (let tries = 0; tries < 3; tries++) {
        const remote = await call("GET");
        const local = localDoc();
        const merged = merge(local, remote.data);
        // 내 기기에 반영 (바뀐 경우만) → 위젯 다시 그리기
        if (sig(merged) !== sig(local)) {
          KEYS.forEach((k) => rawSet(k, merged.lists[k]));
          App.emit("sync-updated");
        }
        rawSet("sync.deleted", merged.deleted);
        // 서버에 반영 (서버 내용과 다를 때만)
        if (!remote.data || sig(merged) !== sig(remote.data) || JSON.stringify(merged.deleted) !== JSON.stringify(remote.data.deleted || {})) {
          try { await call("PUT", { baseRev: remote.rev, data: merged }); }
          catch (e) { if (e.conflict) continue; throw e; } // 그 사이 다른 기기가 저장 → 다시 받아 합치기
        }
        break;
      }
      Store.set("sync.status", { ok: true, time: Date.now() });
    } catch (err) {
      console.warn("동기화 실패:", err);
      Store.set("sync.status", { ok: false, time: Date.now(), msg: err.message });
    }
    busy = false;
    App.emit("sync-status");
    if (again) { again = false; schedule(500); }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }

  // ─────────────────────────────────────────────────────────────
  // 4. ⚙ 설정 항목
  // ─────────────────────────────────────────────────────────────
  function statusText() {
    if (!server()) return "서버 주소가 없습니다. README의 '나만의 서버 만들기'를 먼저 해 주세요.";
    if (!key()) return "동기화 비밀번호를 입력하면 이 기기의 할 일·기념일이 다른 기기와 같아집니다.";
    const s = Store.get("sync.status", null);
    if (!s) return "아직 동기화하지 않았습니다.";
    return s.ok ? `동기화됨 · 마지막 ${App.fmtDateTime(s.time)}` : `⚠ 동기화 실패: ${s.msg} (${App.fmtDateTime(s.time)})`;
  }
  function settingsSection() {
    const status = h("p", { class: "muted small", text: statusText() });
    const url = h("input", { type: "url", value: Store.get("server.url", ""), placeholder: CONFIG.proxyUrl || "https://dash-proxy.아이디.workers.dev", "aria-label": "서버 주소" });
    const pw = h("input", { type: "password", value: key(), placeholder: "동기화 비밀번호", autocomplete: "off", "aria-label": "동기화 비밀번호" });
    const save = h("button", { class: "btn primary", type: "button", text: "저장 후 동기화", onclick: async () => {
      const u = url.value.trim();
      if (u && !/^https:\/\/[\w.-]+(\/.*)?$/.test(u)) { App.toast("서버 주소는 https:// 로 시작해야 합니다"); return; }
      rawSet("server.url", u);
      rawSet("sync.key", pw.value);
      if (!enabled()) { status.textContent = statusText(); return; }
      status.textContent = "동기화 중…";
      await syncNow();
      status.textContent = statusText();
      App.toast(Store.get("sync.status", {}).ok ? "동기화했습니다" : "동기화 실패 — 비밀번호와 서버 설정을 확인하세요");
    } });
    const onUpd = () => { if (status.isConnected) status.textContent = statusText(); };
    App.on("sync-status", onUpd);
    return h("div", { class: "set-section" },
      h("h4", { text: "기기 간 동기화 (할 일·기념일·D-Day·링크)" }), status,
      h("div", { class: "doodle-form" },
        CONFIG.proxyUrl ? null : url, pw, save));
  }

  // ── 시작 ──
  App.settingsExtras = [...(App.settingsExtras || []), settingsSection];
  window.addEventListener("DOMContentLoaded", () => { if (enabled()) schedule(300); });
  App.on("resume", () => { if (enabled()) schedule(200); });                       // 화면으로 돌아오면
  setInterval(() => { if (enabled() && !document.hidden) syncNow(); }, 60 * 1000);  // 1분마다
})();
