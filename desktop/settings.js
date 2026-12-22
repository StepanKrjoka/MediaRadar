(() => {
  const api = window.radar;
  const $ = (id) => document.getElementById(id);
  const FALLBACK_TOPICS = [
    { id: "oil", title: "Нафта і пальне" }, { id: "gas", title: "Газ" }, { id: "power", title: "Електроенергія" },
    { id: "renewables", title: "ВДЕ і накопичення" }, { id: "logistics", title: "Логістика" }, { id: "industry", title: "Промисловість" },
  ];
  let S = null;
  const save = (patch) => api.setSettings(patch).then((s) => { S = s; });

  function radios(name, value, onChange) {
    document.querySelectorAll(`input[name=${name}]`).forEach((r) => {
      r.checked = r.value === value;
      r.onchange = () => r.checked && onChange(r.value);
    });
  }
  function topicBoxes(el, topics, chosen, key) {
    el.innerHTML = topics.map((t) => `<label><input type="checkbox" value="${t.id}" ${chosen.includes(t.id) ? "checked" : ""}> ${t.title}</label>`).join("");
    el.onchange = () => save({ [key]: [...el.querySelectorAll("input:checked")].map((i) => i.value) });
  }

  async function init() {
    const { settings, widgets, order, version } = await api.getSettings();
    const st = await api.getState();
    S = settings;
    $("ver").textContent = `Версія ${version}`;
    $("baseUrl").value = S.baseUrl || "";
    radios("theme", S.theme, (v) => save({ theme: v }));
    $("opacity").value = S.opacity; $("opv").textContent = Math.round(S.opacity * 100) + "%";
    $("opacity").oninput = () => { $("opv").textContent = Math.round($("opacity").value * 100) + "%"; };
    $("opacity").onchange = () => save({ opacity: Number($("opacity").value) });

    const g = $("wgrid");
    for (const id of order) {
      const w = S.widgets[id];
      g.insertAdjacentHTML("beforeend", `<span>${widgets[id].title}</span>
        <input type="checkbox" data-w="${id}" data-k="show" ${w.show ? "checked" : ""} aria-label="Показувати: ${widgets[id].title}">
        <input type="checkbox" data-w="${id}" data-k="onTop" ${w.onTop ? "checked" : ""} aria-label="Поверх вікон: ${widgets[id].title}">`);
    }
    g.onchange = (e) => { const i = e.target; if (i.dataset.w) save({ widgets: { [i.dataset.w]: { [i.dataset.k]: i.checked } } }); };
    $("reset").onclick = () => api.resetPositions();

    radios("feedSize", S.feedSize, (v) => save({ feedSize: v }));
    const topics = st?.news?.topics?.length ? st.news.topics : FALLBACK_TOPICS;
    topicBoxes($("feedTopics"), topics, S.feedTopics || [], "feedTopics");
    radios("notify", S.notify, (v) => save({ notify: v }));
    topicBoxes($("notifyTopics"), topics, S.notifyTopics || [], "notifyTopics");

    $("paOn").checked = !!S.priceAlerts.enabled; $("paPct").value = S.priceAlerts.pct;
    $("paOn").onchange = () => save({ priceAlerts: { enabled: $("paOn").checked } });
    $("paPct").onchange = () => save({ priceAlerts: { pct: Math.max(0.5, Number($("paPct").value) || 3) } });
    $("autostart").checked = !!S.autostart;
    $("autostart").onchange = () => save({ autostart: $("autostart").checked });

    $("test").onclick = async () => {
      const u = $("baseUrl").value.trim();
      $("testRes").className = "res"; $("testRes").textContent = "Перевіряю…";
      const r = await api.testUrl(u);
      if (r.ok) { await save({ baseUrl: u }); $("testRes").className = "res ok"; $("testRes").textContent = `Працює: у стрічці ${r.items} новин. Збережено.`; }
      else { $("testRes").className = "res bad"; $("testRes").textContent = r.error; }
    };
    goto(location.hash.slice(1));
  }
  function goto(id) { const el = id && $(id); if (el) { location.hash = id; el.scrollIntoView({ block: "start" }); } }
  api.onGoto(goto);
  init();
})();
