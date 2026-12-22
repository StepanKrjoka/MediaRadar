// Один файл малює будь-який віджет: ?w=feed | oil | gas | fuel | nbu
(() => {
  const W = new URLSearchParams(location.search).get("w") || "feed";
  const TZ = "Europe/Kyiv";
  const $panel = document.getElementById("panel");
  const api = window.radar;
  let st = null;

  // ---------- допоміжне ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = (d) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: d, maximumFractionDigits: d });
  const f2 = nf(2), f4 = nf(4);
  const fTime = new Intl.DateTimeFormat("uk-UA", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fDate = new Intl.DateTimeFormat("uk-UA", { timeZone: TZ, day: "2-digit", month: "2-digit" });
  const dKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
  const dayDate = (s) => s ? fDate.format(new Date(s + "T12:00:00")) : "";
  const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const dir = (v) => (v > 0 ? "up" : v < 0 ? "down" : "flat");
  const pct = (v) => v == null ? "" : `${v > 0 ? "▲" : v < 0 ? "▼" : ""} ${f2.format(Math.abs(v))}%`;
  const delta = (v, fmt = f2) => v == null ? "—" : `${sign(v)}${fmt.format(Math.abs(v))}`;
  function when(iso) {
    const d = new Date(iso);
    return dKey(d) === dKey(new Date()) ? fTime.format(d) : `${fDate.format(d)}, ${fTime.format(d)}`;
  }
  function plural(n, a, b, c) { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c; }
  const store = {
    get(k, d) { try { const v = localStorage.getItem("w." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("w." + k, JSON.stringify(v)); } catch {} },
  };

  const ICON = {
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
    open: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>',
  };
  const btn = (id, title, icon) => `<button class="ib" data-act="${id}" title="${title}" aria-label="${title}">${ICON[icon]}</button>`;
  const gearBtn = () => btn("settings", "Налаштування", "gear");

  function spark(values, w, h, up) {
    const v = (values || []).filter((x) => x != null);
    if (v.length < 2) return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"></svg>`;
    const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
    const pts = v.map((y, i) => [(i / (v.length - 1)) * (w - 2) + 1, h - 3 - ((y - lo) / span) * (h - 6)]);
    const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const col = up ? "var(--up)" : "var(--down)";
    const id = "g" + Math.random().toString(36).slice(2, 8);
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <polygon points="1,${h} ${line} ${w - 1},${h}" fill="url(#${id})"/>
      <polyline points="${line}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  function foot(extra) {
    if (!st) return "";
    if (!st.lastOk) return `<div class="foot err">${esc(st.lastError || "Завантаження…")}</div>`;
    const stale = st.lastError ? ` · немає зв'язку` : "";
    return `<div class="foot ${st.lastError ? "err" : ""}">${extra ? esc(extra) + " · " : ""}оновлено ${fTime.format(new Date(st.lastOk))}${stale}</div>`;
  }

  // ---------- нафта ----------
  function quoteRow(q, label, sub, cur) {
    if (!q) return `<div class="q"><div class="nm">${label}</div><div class="px" style="color:var(--faint)">—</div></div>`;
    return `<div class="q" title="${esc(q.source || "")}">
      <div class="nm">${label}<small>${esc(sub)}</small></div>
      <div class="px">${f2.format(q.price)}<u>${cur}</u></div>
      <div class="sp"><span class="badge ${dir(q.chg_pct)}">${pct(q.chg_pct)}</span>${spark(q.spark, 108, 28, (q.chg ?? 0) >= 0)}</div>
    </div>`;
  }
  function renderOil() {
    const o = st?.markets?.oil || {};
    const sub = (q, def) => q?.date && !q.delayed ? `за ${dayDate(q.date)}` : def;
    const s = o.spread;
    $panel.innerHTML = `
      <div class="head"><h1>Нафта</h1><span class="sub">$ за барель</span><div class="tools">${gearBtn()}</div></div>
      <div class="body">
        ${quoteRow(o.brent, "Brent", sub(o.brent, "ICE"), "$")}
        ${quoteRow(o.wti, "WTI", sub(o.wti, "NYMEX"), "$")}
        ${quoteRow(o.urals, "Urals", o.urals?.date ? `за ${dayDate(o.urals.date)}` : "Мінфін", "$")}
        ${s ? `<div class="spread" title="${esc(s.note)}"><span>Дисконт Urals до Brent</span><b>${delta(s.value)} $</b></div>` : ""}
      </div>${foot("ф'ючерси, затримка ~15 хв")}`;
  }

  // ---------- газ ----------
  function renderGas() {
    const q = st?.markets?.gas?.ttf;
    $panel.innerHTML = `
      <div class="head"><h1>Газ TTF</h1><span class="sub">€/МВт·год · ICE Endex</span><div class="tools">${gearBtn()}</div></div>
      <div class="body">${q ? `
        <div class="big"><div class="px">${f2.format(q.price)}<u>€</u></div><span class="badge ${dir(q.chg_pct)}">${pct(q.chg_pct)}</span></div>
        <div class="wide-spark">${spark(q.spark, 268, 52, (q.chg ?? 0) >= 0)}</div>` : `<div class="empty">Котирування ще не надійшли</div>`}
      </div>${foot("зміна за добу")}`;
  }

  // ---------- пальне ----------
  function renderFuel() {
    const f = st?.markets?.fuel;
    const items = f?.items || [];
    $panel.innerHTML = `
      <div class="head"><h1>Пальне на АЗС</h1><span class="sub">середні, грн/л</span><div class="tools">${gearBtn()}</div></div>
      <div class="body">${items.length ? `<div class="rows">${items.map((it, i) => `
          <div class="n ${i ? "" : "r0"}">${esc(it.name)}</div>
          <div class="v ${i ? "" : "r0"}">${f2.format(it.price)}</div>
          <div class="c ${dir(it.chg)} ${i ? "" : "r0"}" title="зміна за добу, грн">${it.chg == null ? "—" : delta(it.chg)}</div>`).join("")}
        </div>` : `<div class="empty">Ціни Мінфіну ще не надійшли</div>`}
      </div>${foot(f?.date ? `Мінфін / А-95, ${dayDate(f.date)}` : "Мінфін / А-95")}`;
  }

  // ---------- НБУ ----------
  function renderNbu() {
    const n = st?.markets?.nbu || {};
    const row = (code, q) => q ? `<div class="fx">
        <div class="cc">${code}</div>
        <div class="v">${f4.format(q.rate)}</div>
        <div class="r"><span class="c ${dir(q.chg)}">${delta(q.chg, f4)}</span>${spark(q.spark, 84, 22, (q.chg ?? 0) >= 0)}</div>
      </div>` : `<div class="fx"><div class="cc">${code}</div><div class="v" style="color:var(--faint)">—</div><div></div></div>`;
    const tm = n.usd?.tomorrow || n.eur?.tomorrow;
    $panel.innerHTML = `
      <div class="head"><h1>Курс НБУ</h1><span class="sub">${n.usd?.date ? "на " + dayDate(n.usd.date) : "грн"}</span><div class="tools">${gearBtn()}</div></div>
      <div class="body">${row("USD", n.usd)}${row("EUR", n.eur)}
        ${tm ? `<div class="tomorrow">На ${dayDate(tm.date)}: USD <b>${n.usd?.tomorrow ? f4.format(n.usd.tomorrow.rate) : "—"}</b> · EUR <b>${n.eur?.tomorrow ? f4.format(n.eur.tomorrow.rate) : "—"}</b></div>` : ""}
      </div>${foot("офіційний курс")}`;
  }

  // ---------- стрічка ----------
  const SECTIONS = [["ukraine", "Україна"], ["europe", "Європа"], ["world", "Світ"], ["google", "Google"]];
  let mode = store.get("mode", "important");      // important | feed
  let sect = store.get("sect", "ukraine");
  let scrollTop = 0;

  function topicName(id) { return (st?.news?.topics || []).find((t) => t.id === id)?.title || id; }
  function byTopic(i) { const ft = st?.feedTopics || []; return !ft.length || (i.topics || []).some((t) => ft.includes(t)); }

  function newsCard(i, opts = {}) {
    const isNew = (st.newIds || []).includes(i.id) && !st.read?.[i.id];
    const isRead = !!st.read?.[i.id];
    return `<button class="news ${isNew ? (i.important ? "is-imp" : "is-new") : ""} ${isRead ? "read" : ""}" data-url="${esc(i.url)}" data-id="${esc(i.id)}"
        ${i.orig_shown ? `title="Оригінал: ${esc(i.orig_shown)}"` : ""}>
      <span class="t">${esc(i.title)}</span>
      <span class="m">${isNew ? '<span class="nw">нове</span>' : ""}${opts.hot && i.important ? '<span class="hot">Важливо</span>' : ""}
        <span>${esc(i.source)}${(i.sources || []).length > 1 ? ` +${i.sources.length - 1}` : ""}</span>
        ${opts.ua && i.ua ? '<span class="ua">Україна</span>' : ""}
        <span>${when(i.published)}</span></span>
    </button>`;
  }

  function renderFeed() {
    const list = document.querySelector(".list");
    if (list) scrollTop = list.scrollTop;
    const items = st?.news?.items || [];
    const g = st?.news?.google || { trends: [], news: [] };
    let html = "";
    if (!st?.news) {
      html = `<div class="empty">${st?.lastError ? esc(st.lastError) : "Завантаження стрічки…"}<br>${st?.lastError ? '<button data-act="settings">Відкрити налаштування</button>' : ""}</div>`;
    } else if (mode === "important") {
      const L = items.filter((i) => i.important && byTopic(i));
      html = L.length ? L.map((i) => newsCard(i)).join("") : `<div class="empty">Зараз важливих новин немає</div>`;
    } else if (sect === "google") {
      const tr = g.trends.filter(byTopic).slice(0, 5);
      const gn = g.news.filter(byTopic);
      html = (tr.length ? `<div class="sect">Що шукають в Україні</div>` + tr.map((t) => `<div class="trend"><div class="tq">${esc(t.query_uk || t.query)}</div><div class="tv">${esc(t.traffic || "")} пошуків · ${t.topics.map(topicName).join(", ")}</div></div>`).join("") : "")
        + `<div class="sect">У топі Google News</div>`
        + (gn.length ? gn.map((n) => newsCard({ ...n, sources: [n.source] })).join("") : `<div class="empty">Немає новин за вашими темами</div>`);
    } else {
      const L = items.filter((i) => (i.tabs || []).includes(sect) && byTopic(i));
      html = L.length ? L.map((i) => newsCard(i, { hot: true, ua: sect === "europe" })).join("") : `<div class="empty">Новин немає</div>`;
    }
    const count = items.length;
    $panel.innerHTML = `
      <div class="head">
        <div class="modes" role="tablist">
          <button class="mode ${mode === "important" ? "on" : ""}" data-m="important" role="tab">Важливе</button>
          <button class="mode ${mode === "feed" ? "on" : ""}" data-m="feed" role="tab">Стрічка</button>
        </div>
        <div class="tools">${btn("refresh", "Оновити", "refresh")}${btn("site", "Відкрити MediaRadar", "open")}${gearBtn()}</div>
      </div>
      <div class="meta-line"><span class="dot" aria-hidden="true"></span>${st?.lastOk ? `оновлено ${fTime.format(new Date(st.lastOk))} · ${count} ${plural(count, "новина", "новини", "новин")}` : "немає зв'язку"}${st?.lastError && st?.lastOk ? " · немає зв'язку" : ""}</div>
      ${mode === "feed" ? `<div class="chips">${SECTIONS.map(([id, t]) => `<button class="chip ${sect === id ? "on" : ""}" data-s="${id}">${t}</button>`).join("")}</div>` : ""}
      <div class="list">${html}</div>`;
    const nl = document.querySelector(".list");
    if (nl) nl.scrollTop = scrollTop;
  }

  // ---------- малювання й дії ----------
  const RENDER = { feed: renderFeed, oil: renderOil, gas: renderGas, fuel: renderFuel, nbu: renderNbu };
  function apply(s) {
    st = s;
    document.documentElement.dataset.theme = s.theme || "dark";
    document.documentElement.style.setProperty("--a", String(s.opacity ?? 0.88));
    RENDER[W]();
  }

  $panel.addEventListener("click", (e) => {
    const n = e.target.closest(".news");
    if (n) { api.open(n.dataset.url); api.markRead(n.dataset.id); return; }
    const m = e.target.closest(".mode");
    if (m) { mode = m.dataset.m; store.set("mode", mode); scrollTop = 0; renderFeed(); return; }
    const c = e.target.closest(".chip");
    if (c) { sect = c.dataset.s; store.set("sect", sect); scrollTop = 0; renderFeed(); return; }
    const a = e.target.closest("[data-act]");
    if (!a) return;
    if (a.dataset.act === "settings") api.openSettings({ feed: "feed", oil: "oil", gas: "oil", fuel: "widgets", nbu: "widgets" }[W]);
    if (a.dataset.act === "refresh") api.refresh();
    if (a.dataset.act === "site" && st?.baseUrl) api.open(st.baseUrl);
  });
  // Новини відкриваються й середньою кнопкою миші
  $panel.addEventListener("auxclick", (e) => { const n = e.target.closest(".news"); if (n) { api.open(n.dataset.url); api.markRead(n.dataset.id); } });

  api.onState(apply);
  api.getState().then(apply);
  setInterval(() => st && RENDER[W](), 60_000);   // оновлює «сьогодні/вчора» і час
})();
