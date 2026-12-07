// =====================================================================
// storage.js — 데이터 저장·백업 담당
// 브라우저의 localStorage(브라우저 안의 작은 저장 공간)에 "dash." 로 시작하는 이름으로 저장합니다.
// ※ 데이터는 기기(브라우저)마다 저장됩니다. 할 일·기념일은 sync.js가 내 서버로 기기 간 동기화합니다.
// =====================================================================

const Store = (() => {
  const PREFIX = "dash.";
  const memory = {}; // localStorage를 못 쓰는 환경(사파리 개인정보 보호 모드 등)용 임시 저장소

  // localStorage 사용 가능 여부 확인
  let canUse = true;
  try {
    localStorage.setItem(PREFIX + "_test", "1");
    localStorage.removeItem(PREFIX + "_test");
  } catch {
    canUse = false;
  }

  // 값 읽기 (없거나 깨졌으면 기본값)
  function get(key, fallback) {
    try {
      const raw = canUse ? localStorage.getItem(PREFIX + key) : memory[key];
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  // 값 저장 (저장 공간이 가득 차면 false)
  function set(key, value) {
    const raw = JSON.stringify(value);
    try {
      if (canUse) localStorage.setItem(PREFIX + key, raw);
      else memory[key] = raw;
      return true;
    } catch (err) {
      console.warn("저장 실패:", key, err);
      return false;
    }
  }

  function remove(key) {
    try {
      if (canUse) localStorage.removeItem(PREFIX + key);
      else delete memory[key];
    } catch { /* 무시 */ }
  }

  // 이 대시보드가 저장한 모든 이름 목록
  function keys() {
    if (!canUse) return Object.keys(memory);
    const list = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) list.push(k.slice(PREFIX.length));
    }
    return list;
  }

  // ── 백업: 모든 데이터를 하나의 JSON 객체로 ──
  // 캐시(임시 데이터)는 빼고, 직접 입력한 기록만 담습니다.
  function exportData() {
    const data = {};
    keys()
      .filter((k) => !k.startsWith("cache.") && !k.startsWith("sync.")) // 임시 자료·동기화 비밀번호는 백업에서 제외
      .forEach((k) => { data[k] = get(k, null); });
    return { app: "my-dashboard", version: 2, exportedAt: new Date().toISOString(), data };
  }

  // ── 복원: 백업 파일 내용 넣기 ──
  function importData(obj) {
    if (!obj || obj.app !== "my-dashboard" || typeof obj.data !== "object") {
      throw new Error("이 대시보드의 백업 파일이 아닙니다.");
    }
    Object.entries(obj.data).forEach(([k, v]) => {
      // 이름에 이상한 글자가 있으면 건너뜀 (안전장치)
      if (/^[\w.\-가-힣]+$/.test(k)) set(k, v);
    });
  }

  // 모든 데이터 지우기 (초기화)
  function clearAll() {
    keys().forEach(remove);
  }

  // ── 1.0 → 2.0 데이터 이전 ──
  // 1.0의 할 일은 {id, text, cat, done, star} 형태였으므로 새 항목(우선순위·마감일 등)을 채워 넣습니다.
  // 영어 기록(learned, review, studyDays)과 테마는 이름이 같아 그대로 쓰입니다.
  function migrate() {
    if (get("version", 1) >= 2) return;
    const todos = get("todos", []);
    if (Array.isArray(todos)) {
      set("todos", todos.map((t) => ({
        id: t.id || Date.now() + Math.random(),
        text: String(t.text || ""),
        cat: t.cat || "개인",
        priority: t.priority || "보통",
        due: t.due || "",
        repeat: t.repeat || "none",
        star: !!t.star,
        done: !!t.done,
        doneAt: t.doneAt || (t.done ? Date.now() : null),
        created: t.created || t.id || Date.now(),
      })));
    }
    // 1.0의 위젯 배치 정보는 2.0과 맞지 않아 삭제 (기본 배치로 시작)
    remove("layout");
    // 1.0 테마 값(localStorage "dash.theme")은 JSON이 아닌 글자 그대로 저장되어 있어 변환
    try {
      const oldTheme = canUse ? localStorage.getItem(PREFIX + "theme") : null;
      if (oldTheme === "dark" || oldTheme === "light") set("theme", oldTheme);
    } catch { /* 무시 */ }
    set("version", 2);
  }

  return { get, set, remove, keys, exportData, importData, clearAll, migrate, canUse };
})();
