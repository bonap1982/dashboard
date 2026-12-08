// =====================================================================
// news.js — ⑤ 뉴스 위젯 (국내외 주요 → 경제·금융 → 포스코)
// · 언론사가 공개한 RSS(제목·링크 목록)만 읽습니다. 본문은 가져오지 않습니다(저작권 준수).
// · 표시: 제목, 출처, 게시일, 원문 링크. 확인되지 않은 뉴스는 만들지 않습니다.
// · 자동 수집이 실패하면 마지막 성공 목록 + 원문 사이트 바로가기 + 직접 등록 기능 제공.
// =====================================================================

(() => {
  const { h, $ } = App;
  const REFRESH_MS = (CONFIG.news.refreshMinutes || 30) * 60 * 1000;
  const CATS = CONFIG.news.categories;
  let active = Store.get("news.tab", CATS[0].id);
  let loading = false;

  // 직접 등록한 뉴스 목록
  const manual = () => Store.get("news.manual", []);

  // ── RSS 글자 → 기사 목록 ──
  function parseFeed(xmlText, feed) {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.querySelector("parsererror")) throw new Error("RSS 형식 오류");
    const isYna = feed.url.includes("yna.co.kr");
    return Array.from(doc.getElementsByTagName("item")).map((it) => {
      const get = (tag) => ((it.getElementsByTagName(tag)[0] || {}).textContent || "").trim();
      let title = get("title");
      const source = get("source") || get("News:Source") || (isYna ? "연합뉴스" : feed.name); // News:Source = Bing 뉴스의 언론사
      // 구글 뉴스 제목 끝의 " - 언론사" 제거 (출처는 따로 표시)
      if (title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
      const time = Date.parse(get("pubDate")) || Date.parse(get("dc:date")) || null;
      // Bing 뉴스 링크는 Bing을 거치는 주소 → 안에 들어 있는 원문 주소를 꺼냄
      let link = get("link");
      try { const u = new URL(link); if (u.hostname.endsWith("bing.com") && u.searchParams.get("url")) link = u.searchParams.get("url"); } catch {}
      return { title, link: App.safeUrl(link), source, time, via: feed.name };
    }).filter((x) => x.title && x.link);
  }

  // ── 분류 하나 불러오기 (피드 여러 개를 차례로) ──
  async function loadCategory(cat) {
    const items = [];
    const failed = [];
    for (const feed of cat.feeds) {
      // 실패하면 2초 뒤 한 번 더 시도 (무료 중계가 가끔 실패하기 때문)
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          if (attempt) await new Promise((r) => setTimeout(r, 2000));
          const { text } = await App.fetchRelay(feed.url, 15000);
          let got = parseFeed(text, feed);
          // 분류에 키워드(match)가 있으면 제목에 그 단어가 든 기사만 남김 (예: 포스코|POSCO)
          if (cat.match) { const re = new RegExp(cat.match, "i"); got = got.filter((x) => re.test(x.title)); }
          items.push(...got);
          ok = true;
        } catch (err) {
          console.warn("뉴스 피드 실패:", feed.name, err);
        }
      }
      if (!ok) failed.push(feed.name);
    }
    // 같은 제목 중복 제거 → 최신순 정렬
    const seen = new Set();
    const unique = items.filter((x) => {
      const key = x.title.replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => (b.time || 0) - (a.time || 0));
    return { items: unique.slice(0, 40), failed, ok: items.length > 0 };
  }

  async function load() {
    if (loading) return;
    loading = true;
    const btn = $("#newsRefresh");
    btn.classList.add("spin");
    const cache = Store.get("cache.news", {});
    // 지금 보고 있는 분류를 먼저 불러와 빨리 보여줌
    const order = [CATS.find((c) => c.id === active), ...CATS.filter((c) => c.id !== active)].filter(Boolean);
    for (const cat of order) {
      const r = await loadCategory(cat);
      const prev = cache[cat.id] || {};
      cache[cat.id] = r.ok
        ? { items: r.items, time: Date.now(), failed: r.failed, lastTry: Date.now() }
        : { ...prev, lastTry: Date.now(), failed: r.failed, allFailed: true }; // 실패 → 예전 목록 유지
      if (r.ok) delete cache[cat.id].allFailed;
      Store.set("cache.news", cache);
      if (cat.id === active) render();
    }
    render();
    btn.classList.remove("spin");
    loading = false;
  }

  // ── 화면 그리기 ──
  function render() {
    const body = $("#newsBody");
    body.innerHTML = "";
    const cache = Store.get("cache.news", {});

    // 분류 탭
    const tabs = h("div", { class: "tabs" });
    CATS.forEach((c) => tabs.append(h("button", {
      class: "tab" + (c.id === active ? " active" : ""), type: "button", text: c.title,
      onclick: () => { active = c.id; Store.set("news.tab", active); render(); },
    })));
    body.append(tabs);

    const cat = CATS.find((c) => c.id === active) || CATS[0];
    const data = cache[cat.id] || {};
    const mine = manual().filter((m) => m.cat === cat.id).map((m) => ({ ...m, manual: true, time: Date.parse(m.date + "T09:00:00+09:00") }));
    // 다른 탭(exclude)에 이미 있는 기사는 빼기 — 제목 비교 (언론사 꼬리표 " - ○○" 와 공백 무시)
    const norm = (t) => String(t || "").replace(/\s+-\s+[^-]+$/, "").replace(/[\s"'“”‘’…·.,]/g, "");
    const other = new Set((cat.exclude || []).flatMap((id) => ((cache[id] || {}).items || []).map((x) => norm(x.title))));
    const auto = (data.items || []).filter((x) => !other.has(norm(x.title)));
    // 직접 등록한 뉴스 + 자동 수집 뉴스를 최신순으로 합쳐 최대 itemsPerCategory개(기본 5)만 표시
    const list = [...mine, ...auto]
      .sort((a, b) => (b.time || 0) - (a.time || 0))
      .slice(0, CONFIG.news.itemsPerCategory);

    const ul = h("ul", { class: "news-list" });
    if (!list.length) {
      ul.append(h("li", { class: "empty", text: data.lastTry ? "가져온 뉴스가 없습니다. 아래 바로가기나 '+ 등록'을 이용해 주세요." : "뉴스를 불러오는 중…" }));
    }
    list.forEach((n) => {
      const href = App.safeUrl(n.link || n.url);
      const meta = h("div", { class: "news-meta" },
        h("span", { text: n.source }),
        h("span", { text: "·" }),
        h("span", { text: n.manual ? n.date : n.time ? App.fmtDateTime(n.time) : "날짜 없음" }));
      if (n.manual) {
        meta.append(h("span", { class: "badge gray", text: "직접 등록" }),
          h("button", { class: "mini-icon", type: "button", title: "삭제", text: "✕", onclick: () => removeManual(n.id) }));
      }
      ul.append(h("li", { class: "news-item" },
        href ? h("a", { href, target: "_blank", rel: "noopener noreferrer", text: n.title }) : h("span", { text: n.title }),
        meta));
    });
    body.append(ul);

    // 상태 줄
    const st = h("p", { class: "status" });
    if (data.allFailed) {
      st.classList.add("err");
      st.textContent = `자동 수집 실패${data.time ? " · 마지막 성공 " + App.fmtDateTime(data.time) + " 목록 표시" : ""}. 아래 원문 사이트를 이용해 주세요.`;
    } else if (data.time) {
      st.textContent = `업데이트 ${App.fmtDateTime(data.time)} · 출처: ${[...new Set(cat.feeds.map((f) => f.name.split(" ")[0]))].join(", ")}` +
        (data.failed && data.failed.length ? ` (일부 실패: ${data.failed.join(", ")})` : "");
    }
    body.append(st);

    // 원문 사이트 바로가기 (항상 표시)
    body.append(h("div", { class: "news-links" },
      ...cat.links.map((l) => h("a", { class: "chip", href: l.url, target: "_blank", rel: "noopener noreferrer", text: l.name + " ↗" }))));
  }

  // ── 직접 등록 ──
  function removeManual(id) {
    if (!App.ask("이 뉴스를 목록에서 삭제할까요?")) return;
    Store.set("news.manual", manual().filter((m) => m.id !== id));
    render();
  }
  function openAdd() {
    const cat = h("select", null, ...CATS.map((c) => h("option", { value: c.id, text: c.title, selected: c.id === active })));
    const title = h("input", { type: "text", maxlength: 150, required: true, placeholder: "기사 제목" });
    const source = h("input", { type: "text", maxlength: 30, required: true, placeholder: "예: 포스코 뉴스룸" });
    const date = h("input", { type: "date", required: true, value: App.today() });
    const url = h("input", { type: "url", required: true, placeholder: "https://..." });
    const msg = h("p", { class: "status err" });
    App.openModal("뉴스 직접 등록", h("form", { onsubmit: (e) => {
      e.preventDefault();
      const link = App.safeUrl(url.value);
      if (!link) { msg.textContent = "원문 링크는 http:// 또는 https:// 로 시작해야 합니다."; return; }
      Store.set("news.manual", [...manual(), {
        id: App.uid(), cat: cat.value, title: title.value.trim(), source: source.value.trim(), date: date.value, url: link,
      }]);
      active = cat.value;
      App.closeModal();
      render();
      App.toast("등록했습니다");
    } },
      h("p", { class: "muted small", text: "직접 확인한 기사만 등록해 주세요. 제목·출처·게시일·원문 링크가 표시됩니다." }),
      h("div", { class: "form-grid" },
        h("label", { class: "field" }, h("span", { text: "분류" }), cat),
        h("label", { class: "field" }, h("span", { text: "게시일" }), date),
        h("label", { class: "field full" }, h("span", { text: "제목" }), title),
        h("label", { class: "field" }, h("span", { text: "출처" }), source),
        h("label", { class: "field" }, h("span", { text: "원문 링크" }), url)),
      msg,
      h("div", { class: "form-actions" }, h("button", { class: "btn primary", type: "submit", text: "등록" }))));
  }

  App.register("news", {
    init() {
      render(); // 저장된 목록 먼저
      load();
      $("#newsRefresh").addEventListener("click", load);
      $("#newsAddBtn").addEventListener("click", openAdd);
      setInterval(load, REFRESH_MS);
      App.on("resume", () => {
        const c = Store.get("cache.news", {});
        const t = c[active] && c[active].lastTry;
        if (!t || Date.now() - t > REFRESH_MS) load();
      });
    },
  });
})();
