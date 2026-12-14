/* Holocote : trois vues (Aperçu, Mouvements, Top), données lues dans data/latest.json et data/index.json */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const FILTERS = { minPrice: 5, minLiq: 50, hideAnom: true };
  const DEFAULTS = { region: "us", cur: "USD", period: "1", tranche: "all", dir: "up", ...FILTERS };
  const TRANCHES = { all: [0, Infinity], t1: [0, 100], t2: [100, 1000], t3: [1000, Infinity] };
  const TRANCHE_LABEL = { all: "Toutes", t1: "Moins de 100", t2: "100 à 1 000", t3: "Plus de 1 000" };
  const REGION_LABEL = { us: "États-Unis", eu: "Europe" };
  const REGION_CUR = { us: "USD", eu: "EUR" };
  const PERIODS = { "1": "24 h", "7": "7 jours", "30": "30 jours" };
  const VIEWS = ["apercu", "mouvements", "top"];
  const PAGE = { mouvements: 25, top: 24 };

  let state = load();
  let view = viewFromHash();
  let D = null, IDX = null;
  let limit = { ...PAGE };
  let query = "";

  function load() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("holocote") || "{}") }; } catch (e) { return { ...DEFAULTS }; }
  }
  function save() { try { localStorage.setItem("holocote", JSON.stringify(state)); } catch (e) {} }
  function viewFromHash() { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : "apercu"; }

  // ---------- Formats ----------
  const nf = {};
  function money(v, cur = state.cur) {
    if (v == null || !isFinite(v)) return "—";
    const d = Math.abs(v) >= 1000 ? 0 : 2;
    const k = cur + d;
    nf[k] ||= new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, currencyDisplay: "narrowSymbol", minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[k].format(v);
  }
  const pctFmt = new Intl.NumberFormat("fr-FR", { style: "percent", signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pct = (v) => pctFmt.format(v / 100);
  const intFmt = new Intl.NumberFormat("fr-FR");
  const idxFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dLong = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  const dShort = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dir = (v) => (v == null ? "flat" : v > 0.05 ? "up" : v < -0.05 ? "down" : "flat");
  const ARROW = {
    up: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5l3.5 4.5h-7z" fill="currentColor"/></svg>',
    down: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 9.5L2.5 5h7z" fill="currentColor"/></svg>',
    flat: "",
  };
  const chg = (v, extra = "") => (v == null ? "" : `<span class="chg ${dir(v)}">${ARROW[dir(v)]}${pct(v)}${extra}</span>`);

  // ---------- Prix ----------
  const other = (c) => (c === "USD" ? "EUR" : "USD");
  const convert = (v, from, to) => (v == null ? null : from === to ? v : from === "USD" ? v * D.fx : v / D.fx);
  const native = (c, r = state.region) => (r === "us" ? c.u : c.e);
  const price = (c, r = state.region, cur = state.cur) => convert(native(c, r), REGION_CUR[r], cur);
  const change = (c, r = state.region, p = state.period) => c[(r === "us" ? "u" : "e") + p];
  const liq = (c) => (state.region === "us" ? c.lu : c.le) ?? 0;
  const doubtful = (c) => !!c.a && c.a.some((a) => a === (state.region === "us" ? "du" : "de") || a === (state.region === "us" ? "su" : "se"));

  function eligible(c) {
    const p = price(c);
    if (p == null || p < state.minPrice || liq(c) < state.minLiq) return false;
    if (state.hideAnom && doubtful(c)) return false;
    return true;
  }
  function movers() {
    return D.cards.filter((c) => {
      const v = change(c);
      return v != null && eligible(c) && price(c) / (1 + v / 100) >= state.minPrice;
    });
  }
  function topList() {
    const [lo, hi] = TRANCHES[state.tranche];
    const q = query.trim().toLowerCase();
    return D.cards.filter((c) => {
      if (!eligible(c)) return false;
      const p = price(c);
      if (p < lo || p >= hi) return false;
      return !q || (c.n + " " + (c.s || "")).toLowerCase().includes(q);
    }).sort((a, b) => price(b) - price(a));
  }

  // ---------- Images (TCGdex, puis secours, puis remplacement) ----------
  const PLACEHOLDER = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 245 342"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a1d26"/><stop offset="1" stop-color="#0e1016"/></linearGradient></defs><rect width="245" height="342" rx="12" fill="url(#g)"/><rect x="14" y="14" width="217" height="314" rx="8" fill="none" stroke="#8b7bff" stroke-opacity=".25" stroke-width="2"/><path d="M70 200l30-28 24 17 30-40 22 13 20-28" fill="none" stroke="#8b7bff" stroke-opacity=".55" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><text x="122.5" y="262" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="17" fill="#6c7280">Image indisponible</text></svg>`);
  function sources(c, large) {
    const out = [];
    if (c.img) out.push(D.imgBase + c.img + (large ? "/high.webp" : "/low.webp"));
    if (c.alt) {
      const k = c.alt[0], v = c.alt.slice(2);
      if (k === "p") out.push(`https://images.pokemontcg.io/${v}${large ? "_hires" : ""}.png`);
      else if (k === "s") out.push(`https://images.scrydex.com/pokemon/${v}/${large ? "large" : "small"}`);
      else if (k === "t") out.push(D.imgBase + v + (large ? "/high.webp" : "/low.webp"));
    }
    return out;
  }
  function img(c, large, attrs = "") {
    const [first, ...rest] = sources(c, large);
    if (!first) return `<img alt="" src="${PLACEHOLDER}" ${attrs}>`;
    return `<img alt="" loading="lazy" decoding="async" src="${esc(first)}" data-next="${esc(rest.join("|"))}" ${attrs}>`;
  }
  document.addEventListener("error", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLImageElement) || el.src === PLACEHOLDER) return;
    const next = (el.dataset.next || "").split("|").filter(Boolean);
    if (next.length) { el.dataset.next = next.slice(1).join("|"); el.src = next[0]; } else el.src = PLACEHOLDER;
  }, true);

  // ---------- Morceaux d'interface ----------
  const ICON = {
    filter: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14M6 10h8M8.5 14h3"/></svg>',
    search: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="6"/><path d="M13.5 13.5L17 17"/></svg>',
    arrow: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    empty: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>',
  };
  const filtersChanged = () => Object.keys(FILTERS).some((k) => state[k] !== FILTERS[k]);
  const filterBtn = () => `<button type="button" class="icon-btn" data-open="filterDialog" aria-label="Filtres" title="Filtres">${ICON.filter}${filtersChanged() ? '<span class="badge-dot"></span>' : ""}</button>`;
  const chips = (key, options) => `<div class="chips" role="group">${Object.entries(options).map(([v, l]) => `<button type="button" class="chip" data-set="${key}" data-v="${v}" aria-pressed="${String(state[key]) === v}">${l}</button>`).join("")}</div>`;

  function row(c, i) {
    const v = change(c);
    return `<li class="row reveal" style="--i:${Math.min(i, 14)}" data-id="${esc(c.id)}" tabindex="0">
      <span class="rk">${i + 1}</span>${img(c, false)}
      <span class="who"><div class="n">${esc(c.n)}</div><div class="s">${esc(c.s || "")}</div></span>
      <span class="val"><span class="p">${money(price(c))}</span>${chg(v)}</span>
    </li>`;
  }
  function tile(c, i, withRank = true) {
    const v = change(c);
    return `<article class="tile reveal" style="--i:${Math.min(i, 12)}" data-id="${esc(c.id)}" tabindex="0">
      <div class="holo">${withRank ? `<span class="rank-badge">${i + 1}</span>` : ""}${img(c, true)}</div>
      <div class="meta"><div class="n">${esc(c.n)}</div><div class="s">${esc(c.s || "")}</div>
      <div class="pr"><span class="p">${money(price(c))}</span>${chg(v)}</div></div>
    </article>`;
  }
  function emptyBox(title, text, compact) {
    return `<div class="empty${compact ? " compact" : ""}"><div class="ico">${compact ? ICON.clock : ICON.empty}</div><b>${title}</b><span>${text}</span></div>`;
  }
  const noHistory = () => !D.refs[state.period];
  const historyMsg = () => emptyBox("Les variations arrivent bientôt", state.period === "1" ? "Elles apparaîtront après la prochaine mise à jour quotidienne." : `Il faut ${PERIODS[state.period]} d'historique pour les calculer.`, true);

  // ---------- Vue Aperçu ----------
  function renderApercu() {
    const tk = "all";
    const series = IDX.series[state.region][tk];
    const last = series.at(-1);
    const ref = D.refs[state.period];
    const i0 = ref ? IDX.dates.indexOf(ref) : -1;
    const delta = i0 >= 0 ? (last / series[i0] - 1) * 100 : null;
    const mv = noHistory() ? [] : movers();
    const gain = mv.filter((c) => change(c) > 0).sort((a, b) => change(b) - change(a)).slice(0, 5);
    const lose = mv.filter((c) => change(c) < 0).sort((a, b) => change(a) - change(b)).slice(0, 5);
    const top = topList().slice(0, 12);
    const up = mv.filter((c) => change(c) > 0.05).length;
    const breadth = mv.length ? Math.round((up / mv.length) * 100) : null;

    return `<div class="view">
      <section class="hero">
        <div class="eyebrow reveal"><span class="live"></span>Indice du marché · ${REGION_LABEL[state.region]}</div>
        <div class="big reveal" style="--i:1" data-count="${last}">${idxFmt.format(last)}</div>
        <div class="hero-line reveal" style="--i:2">
          ${delta == null ? `<span>Base 100 au ${dLong(IDX.dates[0])}</span>` : `${chg(delta)}<span>en ${PERIODS[state.period]}</span>`}
          ${breadth == null ? "" : `<span>·</span><span>${breadth} % des cartes en hausse</span>`}
        </div>
        <div class="reveal hero-chips" style="--i:3">${chips("period", PERIODS)}</div>
        <div class="chart reveal" style="--i:3" id="chart"></div>
      </section>

      <section>
        <div class="sec-head reveal"><div><h2>Mouvements</h2><p>Plus fortes variations sur ${PERIODS[state.period]}</p></div>
          <a class="more-link" href="#mouvements">Tout voir ${ICON.arrow}</a></div>
        ${noHistory() ? `<div class="panel reveal">${historyMsg()}</div>` : `<div class="duo">
          <div class="panel reveal"><h3><i style="background:var(--up)"></i>Hausses</h3><ol class="list">${gain.map(row).join("") || emptyBox("Aucune hausse", "Aucune carte ne correspond aux filtres.", true)}</ol></div>
          <div class="panel reveal" style="--i:1"><h3><i style="background:var(--down)"></i>Baisses</h3><ol class="list">${lose.map(row).join("") || emptyBox("Aucune baisse", "Aucune carte ne correspond aux filtres.", true)}</ol></div>
        </div>`}
      </section>

      <section>
        <div class="sec-head reveal"><div><h2>Les plus chères</h2><p>${REGION_LABEL[state.region]} · prix du ${dLong(D.date)}</p></div>
          <a class="more-link" href="#top">Tout voir ${ICON.arrow}</a></div>
        <div class="rail">${top.map((c, i) => tile(c, i)).join("")}</div>
      </section>
    </div>`;
  }

  // ---------- Vue Mouvements ----------
  function renderMouvements() {
    const head = `<div class="sec-head reveal"><div><h2>Mouvements</h2><p>${REGION_LABEL[state.region]} · variation sur ${PERIODS[state.period]}</p></div>
      <div class="sec-tools">${chips("dir", { up: "Hausses", down: "Baisses" })}${chips("period", PERIODS)}${filterBtn()}</div></div>`;
    if (noHistory()) return `<div class="view"><section>${head}<div class="panel reveal">${historyMsg()}</div></section></div>`;
    const mv = movers().filter((c) => (state.dir === "up" ? change(c) > 0 : change(c) < 0))
      .sort((a, b) => (state.dir === "up" ? change(b) - change(a) : change(a) - change(b)));
    const list = mv.slice(0, limit.mouvements);
    return `<div class="view"><section>${head}
      ${list.length ? `<div class="panel full reveal"><ol class="list">${list.map(row).join("")}</ol></div>` : `<div class="panel">${emptyBox("Aucune carte", "Essayez d'assouplir les filtres.")}</div>`}
      ${mv.length > list.length ? `<div class="load-more"><button type="button" class="btn ghost" data-more="mouvements">Afficher plus</button></div>` : ""}
    </section></div>`;
  }

  // ---------- Vue Top ----------
  function renderTop() {
    const all = topList();
    const list = all.slice(0, limit.top);
    return `<div class="view"><section>
      <div class="sec-head reveal"><div><h2>Les plus chères</h2><p>${intFmt.format(all.length)} cartes · ${REGION_LABEL[state.region]} · ${dLong(D.date)}</p></div>
        <div class="sec-tools">
          <label class="search">${ICON.search}<input type="search" id="q" placeholder="Rechercher une carte" value="${esc(query)}" aria-label="Rechercher une carte"></label>
          ${filterBtn()}
        </div></div>
      <div class="sec-tools reveal" style="margin:-4px 0 28px">${chips("tranche", Object.fromEntries(Object.entries(TRANCHE_LABEL).map(([k, l]) => [k, k === "all" ? l : `${l} ${state.cur === "USD" ? "$" : "€"}`])))}</div>
      <div id="topGrid">${topGrid(all, list)}</div>
    </section></div>`;
  }
  function topGrid(all, list) {
    if (!list.length) return `<div class="panel">${emptyBox("Aucune carte", query ? `Aucun résultat pour « ${esc(query)} ».` : "Essayez une autre tranche de prix.")}</div>`;
    return `<div class="grid-cards">${list.map((c, i) => tile(c, i)).join("")}</div>
      ${all.length > list.length ? `<div class="load-more"><button type="button" class="btn ghost" data-more="top">Afficher plus</button></div>` : ""}`;
  }

  // ---------- Graphique ----------
  function renderChart(animate = true) {
    const el = $("#chart");
    if (!el) return;
    const dates = IDX.dates, s = IDX.series[state.region].all;
    if (dates.length < 2) {
      el.innerHTML = `<div class="chart-empty"><div><b>Le suivi a commencé le ${dLong(dates[0])}</b>La courbe s'allongera d'un point chaque jour.</div></div>`;
      return;
    }
    const W = el.clientWidth, H = el.clientHeight, m = { t: 16, r: 8, b: 28, l: 8 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    let lo = Math.min(...s, 100), hi = Math.max(...s, 100);
    const pad = Math.max((hi - lo) * 0.18, 0.4); lo -= pad; hi += pad;
    const x = (i) => m.l + (i / (dates.length - 1)) * iw;
    const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;
    const d = s.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1)).join("");
    const nX = Math.max(2, Math.min(5, Math.floor(iw / 140)));
    const ticks = [...new Set(Array.from({ length: nX }, (_, k) => Math.round((k / (nX - 1)) * (dates.length - 1))))];
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution de l'indice ${REGION_LABEL[state.region]}">
      <defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b7bff" stop-opacity=".35"/><stop offset="1" stop-color="#8b7bff" stop-opacity="0"/></linearGradient></defs>
      <line class="base" x1="${m.l}" x2="${m.l + iw}" y1="${y(100)}" y2="${y(100)}"/>
      <path class="area${animate ? "" : " still"}" fill="url(#ga)" d="${d}L${x(dates.length - 1)},${m.t + ih}L${x(0)},${m.t + ih}Z"/>
      <path class="line${animate ? " draw" : ""}" d="${d}"/>
      ${ticks.map((i) => `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === dates.length - 1 ? "end" : "middle"}">${dShort(dates[i])}</text>`).join("")}
      <g id="hv" style="display:none"><line class="cross" y1="${m.t}" y2="${m.t + ih}"/><circle class="dot" r="6"/></g>
      <circle class="dot" r="5" cx="${x(dates.length - 1)}" cy="${y(s.at(-1))}"/>
      <rect id="hit" x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent"/>
    </svg>`;
    const line = $(".line", el);
    line.style.setProperty("--len", line.getTotalLength());
    const svg = $("svg", el), g = $("#hv", el), tip = $("#tooltip");
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(dates.length - 1, Math.round((((ev.clientX - r.left) / r.width) * W - m.l) / iw * (dates.length - 1))));
      g.style.display = "";
      $("line", g).setAttribute("x1", x(i)); $("line", g).setAttribute("x2", x(i));
      $("circle", g).setAttribute("cx", x(i)); $("circle", g).setAttribute("cy", y(s[i]));
      tip.innerHTML = `<b>${idxFmt.format(s[i])}</b><span>${dLong(dates[i])}</span>`;
      tip.hidden = false;
      const tr = tip.getBoundingClientRect();
      tip.style.left = Math.min(innerWidth - tr.width - 8, Math.max(8, ev.clientX - tr.width / 2)) + "px";
      tip.style.top = (r.top + y(s[i]) * (r.height / H) - tr.height - 14) + "px";
    };
    $("#hit", el).addEventListener("pointermove", move);
    $("#hit", el).addEventListener("pointerdown", move);
    $("#hit", el).addEventListener("pointerleave", () => { g.style.display = "none"; tip.hidden = true; });
  }

  // Le grand chiffre compte jusqu'à sa valeur
  function countUp() {
    const el = $("[data-count]");
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = +el.dataset.count, from = to * 0.96, t0 = performance.now(), dur = 1100;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = idxFmt.format(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- Effet holographique ----------
  function bindHolo(root) {
    if (matchMedia("(hover: none)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    root.addEventListener("pointermove", (e) => {
      const h = e.target.closest(".holo");
      if (!h) return;
      const r = h.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      h.style.setProperty("--ry", ((px - 0.5) * 16).toFixed(2) + "deg");
      h.style.setProperty("--rx", ((0.5 - py) * 16).toFixed(2) + "deg");
      h.style.setProperty("--mx", (px * 100).toFixed(1) + "%");
      h.style.setProperty("--my", (py * 100).toFixed(1) + "%");
      h.style.setProperty("--o", "1");
      h.classList.add("live");
    });
    root.addEventListener("pointerout", (e) => {
      const h = e.target.closest(".holo");
      if (!h || h.contains(e.relatedTarget)) return;
      h.classList.remove("live");
      ["--rx", "--ry"].forEach((p) => h.style.setProperty(p, "0deg"));
      h.style.setProperty("--o", "0");
    });
  }

  // ---------- Rendu ----------
  function paint() {
    const html = view === "mouvements" ? renderMouvements() : view === "top" ? renderTop() : renderApercu();
    $("#app").innerHTML = html;
    renderChart();
    if (view === "apercu") countUp();
    syncChrome();
    save();
  }
  function transition(fn) {
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(fn);
    else fn();
  }
  function syncChrome() {
    $$(".seg").forEach((seg) => $$("button", seg).forEach((b) => b.setAttribute("aria-pressed", String(String(state[seg.dataset.key]) === b.dataset.v))));
    $$("[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
    const active = $(`.tabs a[data-view="${view}"]`), ink = $(".tabs-ink");
    if (active && ink) { ink.style.width = active.offsetWidth + "px"; ink.style.transform = `translateX(${active.offsetLeft}px)`; }
    $("#minPrice").value = state.minPrice;
    $("#minPriceUnit").textContent = state.cur === "USD" ? "$" : "€";
    $("#hideAnom").checked = state.hideAnom;
  }

  // ---------- Fiche détaillée ----------
  function openCard(id, fromEl) {
    const c = D.cards.find((x) => x.id === id);
    if (!c) return;
    const market = (r) => {
      const n = native(c, r);
      const sel = r === state.region ? " sel" : "";
      if (n == null) return `<div class="market${sel}"><div class="lbl">${REGION_LABEL[r]}</div><div class="v" style="color:var(--text-3)">Pas de prix</div></div>`;
      const chs = ["1", "7", "30"].map((p) => { const v = change(c, r, p); return `<span>${p === "1" ? "24 h" : p + " j"} <b class="${dir(v)}">${v == null ? "—" : pct(v)}</b></span>`; }).join("");
      return `<div class="market${sel}"><div class="lbl">${REGION_LABEL[r]} · ${r === "us" ? "TCGplayer" : "Cardmarket"}</div>
        <div class="v">${money(price(c, r))}</div><div class="v2">${money(price(c, r, other(state.cur)), other(state.cur))}</div><div class="chs">${chs}</div></div>`;
    };
    const p = price(c);
    const notes = (c.a || []).includes("x") ? "Les prix américain et européen sont très différents : variante ou état sans doute différent selon le site." : doubtful(c) ? "Prix à vérifier : correspondance douteuse ou saut de prix inhabituel." : "";
    $("#dlgBody").innerHTML = `<div class="detail">
      <div class="holo" style="view-transition-name: card-hero">${img(c, true)}</div>
      <div>
        <h3 id="dlgTitle">${esc(c.n)}</h3>
        <div class="sub">${[c.s, c.no ? "n° " + c.no : "", c.r, c.v].filter(Boolean).map(esc).join(" · ")}</div>
        <div class="price-big">${p == null ? "—" : money(p)}</div>
        <div class="price-alt">${p == null ? `Pas de prix ${REGION_LABEL[state.region] === "Europe" ? "européen" : "américain"}` : `${REGION_LABEL[state.region]} · ${chg(change(c))}<span>${PERIODS[state.period]}</span>`}</div>
        <div class="markets">${market("us")}${market("eu")}</div>
        ${notes ? `<p class="note">${notes}</p>` : ""}
        ${c.pid ? `<div class="actions"><a class="btn ghost" href="https://www.tcgplayer.com/product/${encodeURIComponent(c.pid)}" target="_blank" rel="noopener">Voir sur TCGplayer ${ICON.arrow}</a></div>` : ""}
      </div></div>`;
    const dlg = $("#cardDialog");
    const srcHolo = fromEl && fromEl.querySelector(".holo, img");
    const show = () => { if (srcHolo) srcHolo.style.viewTransitionName = ""; dlg.showModal(); };
    if (srcHolo && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      srcHolo.style.viewTransitionName = "card-hero";
      document.startViewTransition(show);
    } else show();
  }

  // ---------- Événements ----------
  function bind() {
    addEventListener("hashchange", () => {
      const v = viewFromHash();
      if (v === view) return;
      view = v; limit = { ...PAGE };
      transition(() => { paint(); scrollTo({ top: 0, behavior: "instant" }); });
    });
    document.addEventListener("click", (e) => {
      const segBtn = e.target.closest(".seg button");
      if (segBtn) {
        const key = segBtn.closest(".seg").dataset.key;
        let v = segBtn.dataset.v;
        if (key === "minLiq") v = +v;
        if (key === "cur" && v !== state.cur) state.minPrice = Math.round(convert(state.minPrice, state.cur, v) * 100) / 100;
        state[key] = v; limit = { ...PAGE };
        transition(paint);
        return;
      }
      const chip = e.target.closest("[data-set]");
      if (chip) { state[chip.dataset.set] = chip.dataset.v; limit = { ...PAGE }; transition(paint); return; }
      const more = e.target.closest("[data-more]");
      if (more) { limit[more.dataset.more] += PAGE[more.dataset.more]; paint(); return; }
      const opener = e.target.closest("[data-open]");
      if (opener) { $("#" + opener.dataset.open).showModal(); return; }
      if (e.target.closest("[data-close]")) { e.target.closest("dialog").close(); return; }
      const item = e.target.closest("[data-id]");
      if (item && $("#app").contains(item)) { openCard(item.dataset.id, item); return; }
      if (e.target instanceof HTMLDialogElement) e.target.close(); // clic sur le fond
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const item = e.target.closest && e.target.closest("[data-id]");
      if (item) openCard(item.dataset.id, item);
    });
    let t;
    document.addEventListener("input", (e) => {
      if (e.target.id !== "q") return;
      query = e.target.value; limit.top = PAGE.top;
      clearTimeout(t);
      t = setTimeout(() => { $("#topGrid").innerHTML = topGrid(topList(), topList().slice(0, limit.top)); }, 140);
    });
    $("#minPrice").addEventListener("change", (e) => { state.minPrice = Math.max(0, parseFloat(e.target.value) || 0); paint(); });
    $("#hideAnom").addEventListener("change", (e) => { state.hideAnom = e.target.checked; paint(); });
    $("#resetFilters").addEventListener("click", () => {
      state.minPrice = state.cur === "USD" ? FILTERS.minPrice : Math.round(FILTERS.minPrice * D.fx);
      state.minLiq = FILTERS.minLiq; state.hideAnom = FILTERS.hideAnom; paint();
    });
    $("#howBtn").addEventListener("click", () => $("#howDialog").showModal());
    bindHolo(document);
    let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { renderChart(false); syncChrome(); }, 150); });
  }

  // ---------- Démarrage ----------
  Promise.all([
    fetch("data/latest.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/index.json", { cache: "no-cache" }).then((r) => r.json()),
  ]).then(([latest, index]) => {
    D = latest; IDX = index;
    if (!["us", "eu"].includes(state.region)) state.region = "us";
    $("#footDate").textContent = `Prix du ${dLong(D.date)} · 1 $ = ${D.fx.toLocaleString("fr-FR", { maximumFractionDigits: 4 })} € · ${intFmt.format(D.tracked)} cartes suivies`;
    bind();
    paint();
    if (document.fonts) document.fonts.ready.then(syncChrome);
  }).catch((err) => {
    console.error(err);
    $("#app").innerHTML = `<div class="panel">${emptyBox("Données indisponibles", "Rechargez la page dans quelques instants.")}</div>`;
  });
})();
