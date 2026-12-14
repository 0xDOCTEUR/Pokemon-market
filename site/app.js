/* Dashboard du marché des cartes Pokémon : lit data/latest.json et data/index.json */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const DEFAULTS = { region: "us", cur: "USD", period: "1", tranche: "all", minPrice: 5, minLiq: 50, hideAnom: true };
  const TRANCHES = { all: [0, Infinity], t1: [0, 100], t2: [100, 1000], t3: [1000, Infinity] };
  const TRANCHE_LABEL = { all: "toutes tranches", t1: "tranche 0–100", t2: "tranche 100–1 000", t3: "tranche 1 000+" };
  const REGION_LABEL = { us: "États-Unis", eu: "Europe" };
  const REGION_CUR = { us: "USD", eu: "EUR" };
  const PERIOD_LABEL = { "1": "1 jour", "7": "7 jours", "30": "30 jours" };
  const PAGE = 50;

  let state = loadState();
  let D = null;       // latest.json
  let IDX = null;     // index.json
  let rankLimit = PAGE;

  // ---------- État (mémorisé dans le navigateur) ----------
  function loadState() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("pkm-state") || "{}") }; }
    catch (e) { return { ...DEFAULTS }; }
  }
  function saveState() { try { localStorage.setItem("pkm-state", JSON.stringify(state)); } catch (e) {} }

  // ---------- Formats ----------
  const nfCache = {};
  function money(v, cur) {
    if (v == null || !isFinite(v)) return "—";
    const big = Math.abs(v) >= 1000;
    const key = cur + big;
    nfCache[key] ||= new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, minimumFractionDigits: big ? 0 : 2, maximumFractionDigits: big ? 0 : 2 });
    return nfCache[key].format(v);
  }
  const pctFmt = new Intl.NumberFormat("fr-FR", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const pct = (v) => (v == null ? "—" : pctFmt.format(v / 100));
  const intFmt = new Intl.NumberFormat("fr-FR");
  const idxFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dateLong = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const dateShort = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dirClass = (v) => (v == null ? "flat" : v > 0.05 ? "up" : v < -0.05 ? "down" : "flat");
  const arrow = (v) => (v == null ? "" : v > 0.05 ? "▲ " : v < -0.05 ? "▼ " : "");

  // ---------- Prix et conversions ----------
  const other = (cur) => (cur === "USD" ? "EUR" : "USD");
  function convert(v, from, to) {
    if (v == null) return null;
    if (from === to) return v;
    return from === "USD" ? v * D.fx : v / D.fx;
  }
  const native = (c, region) => (region === "us" ? c.u : c.e);
  const selPrice = (c) => convert(native(c, state.region), REGION_CUR[state.region], state.cur);
  const change = (c, region = state.region, period = state.period) => c[(region === "us" ? "u" : "e") + period];
  const liq = (c, region = state.region) => (region === "us" ? c.lu : c.le) ?? 0;

  // Anomalie de fiabilité sur le marché choisi (produit partagé ou bond > ×3 en un jour)
  const isAnom = (c, region = state.region) => !!c.a && c.a.some((a) => a === (region === "us" ? "du" : "de") || a === (region === "us" ? "su" : "se"));
  const isGap = (c) => !!c.a && c.a.includes("x");

  function passesBase(c) {
    const p = selPrice(c);
    if (p == null || p < state.minPrice) return false;
    const [lo, hi] = TRANCHES[state.tranche];
    if (p < lo || p >= hi) return false;
    if (liq(c) < state.minLiq) return false;
    if (state.hideAnom && isAnom(c)) return false;
    return true;
  }
  function passesMove(c) {
    const ch = change(c);
    if (ch == null || !passesBase(c)) return false;
    const prev = selPrice(c) / (1 + ch / 100);
    return prev >= state.minPrice; // l'ancien prix doit aussi dépasser le minimum
  }

  // ---------- Rendu ----------
  function render() {
    syncControls();
    renderKpis();
    renderIndex();
    renderMovers();
    renderRank();
    saveState();
  }

  function syncControls() {
    document.querySelectorAll(".seg").forEach((seg) => {
      const key = seg.dataset.key;
      seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === String(state[key]))));
    });
    $("minPrice").value = state.minPrice;
    $("minPriceUnit").textContent = state.cur === "USD" ? "$" : "€";
    $("minLiq").value = String(state.minLiq);
    $("hideAnom").checked = state.hideAnom;
  }

  function indexAt(region, tranche, date) {
    const i = IDX.dates.indexOf(date);
    return i < 0 ? null : IDX.series[region][tranche][i];
  }

  function renderKpis() {
    const region = state.region, tk = state.tranche;
    const series = IDX.series[region][tk];
    const last = series[series.length - 1];
    const refDate = D.refs[state.period];
    const before = refDate ? indexAt(region, tk, refDate) : null;
    const idxDelta = before ? (last / before - 1) * 100 : null;

    const movers = D.cards.filter(passesMove);
    const ch = movers.map((c) => change(c)).sort((a, b) => a - b);
    const up = ch.filter((v) => v > 0.05).length, down = ch.filter((v) => v < -0.05).length, flat = ch.length - up - down;
    const median = ch.length ? (ch.length % 2 ? ch[(ch.length - 1) / 2] : (ch[ch.length / 2 - 1] + ch[ch.length / 2]) / 2) : null;
    const tracked = D.cards.filter(passesBase).length;
    const noHist = !refDate;
    const histMsg = state.period === "1" ? "Disponible dès la prochaine mise à jour quotidienne" : `Disponible après ${PERIOD_LABEL[state.period]} d'historique`;

    $("heroLabel").textContent = `Indice du marché · ${REGION_LABEL[region]} · ${TRANCHE_LABEL[tk]}`;
    $("heroValue").textContent = idxFmt.format(last);
    $("heroFoot").innerHTML = idxDelta == null ? "Base 100 au " + dateLong(IDX.dates[0]) + " · la courbe se construit jour après jour" : `<span class="delta ${dirClass(idxDelta)}">${arrow(idxDelta)}${pct(idxDelta)}</span> sur ${PERIOD_LABEL[state.period]}`;
    $("navIndex").textContent = idxFmt.format(last);

    $("kpis").innerHTML = `
      <div class="panel kpi">
        <span class="k-label">Hausses / baisses · ${PERIOD_LABEL[state.period]}</span>
        ${noHist || !ch.length ? `<span class="k-value muted">—</span><span class="k-foot">${noHist ? histMsg : "Aucune carte ne correspond aux filtres"}</span>` : `
          <span class="k-value"><span class="delta up">${Math.round((up / ch.length) * 100)} %</span> <span class="muted" style="font-size:16px">/</span> <span class="delta down">${Math.round((down / ch.length) * 100)} %</span></span>
          <div class="breadth" role="img" aria-label="${up} hausses, ${flat} stables, ${down} baisses">
            ${up ? `<span class="b-up" style="flex:${up}"></span>` : ""}${flat ? `<span class="b-flat" style="flex:${flat}"></span>` : ""}${down ? `<span class="b-down" style="flex:${down}"></span>` : ""}
          </div>
          <span class="k-foot">${intFmt.format(up)} en hausse · ${intFmt.format(flat)} stables · ${intFmt.format(down)} en baisse</span>`}
      </div>
      <div class="panel kpi">
        <span class="k-label">Variation médiane · ${PERIOD_LABEL[state.period]}</span>
        ${median == null ? `<span class="k-value muted">—</span><span class="k-foot">${noHist ? histMsg : "Aucune carte ne correspond aux filtres"}</span>` :
          `<span class="k-value"><span class="delta ${dirClass(median)}">${arrow(median)}${pct(median)}</span></span><span class="k-foot">sur ${intFmt.format(ch.length)} cartes filtrées</span>`}
      </div>
      <div class="panel kpi">
        <span class="k-label">Cartes suivies</span>
        <span class="k-value">${intFmt.format(tracked)}</span>
        <span class="k-foot">après filtres, sur ${intFmt.format(D.tracked)} cartes avec prix</span>
      </div>
      <div class="panel kpi">
        <span class="k-label">Taux de change (BCE)</span>
        <span class="k-value">1 $ = ${D.fx.toLocaleString("fr-FR", { maximumFractionDigits: 4 })} €</span>
        <span class="k-foot">1 € = ${(1 / D.fx).toLocaleString("fr-FR", { maximumFractionDigits: 4 })} $</span>
      </div>`;
  }

  // ---------- Graphique de l'indice (SVG) ----------
  function niceTicks(min, max, count) {
    const span = max - min || 1;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(6));
    return ticks;
  }

  function renderIndex() {
    const el = $("indexChart");
    const tk = state.tranche;
    const dates = IDX.dates;
    const regions = ["us", "eu"];
    $("indexLegend").innerHTML = regions.map((r) => `<span class="key"><span class="swatch" style="background:var(--${r})"></span>${REGION_LABEL[r]}</span>`).join("");
    $("indexNote").textContent = `Base 100 au ${dateLong(dates[0])}, pondéré par les prix · ${TRANCHE_LABEL[tk]} (tranches en $ aux États-Unis, en € en Europe).`;

    if (dates.length < 2) {
      el.innerHTML = `<div class="empty"><div><strong>L'indice démarre le ${dateLong(dates[0])} à 100.</strong>La courbe se construit automatiquement, un point par jour, à chaque mise à jour.</div></div>`;
      return;
    }
    const W = el.clientWidth, H = el.clientHeight;
    const m = { t: 12, r: 64, b: 26, l: 44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const all = regions.flatMap((r) => IDX.series[r][tk]).concat([100]);
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = Math.max((hi - lo) * 0.12, 0.5);
    lo -= pad; hi += pad;
    const ticks = niceTicks(lo, hi, 4);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    const x = (i) => m.l + (dates.length === 1 ? iw / 2 : (i / (dates.length - 1)) * iw);
    const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;

    const nX = Math.max(2, Math.min(6, dates.length, Math.floor(iw / 80)));
    const xIdx = [...new Set(Array.from({ length: nX }, (_, k) => Math.round((k / (nX - 1)) * (dates.length - 1))))];

    // Étiquettes de fin : écartées si elles se chevauchent
    const ends = regions.map((r) => ({ r, v: IDX.series[r][tk].at(-1) })).map((e) => ({ ...e, y: y(e.v) }));
    if (Math.abs(ends[0].y - ends[1].y) < 16) {
      const mid = (ends[0].y + ends[1].y) / 2, s = ends[0].y <= ends[1].y ? -1 : 1;
      ends[0].ly = mid + s * 8; ends[1].ly = mid - s * 8;
    } else ends.forEach((e) => (e.ly = e.y));

    el.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution de l'indice du marché, États-Unis et Europe">
        ${ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${m.l + iw}" y1="${y(t)}" y2="${y(t)}"/><text class="axis-text" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${t.toLocaleString("fr-FR")}</text>`).join("")}
        <line class="base100" x1="${m.l}" x2="${m.l + iw}" y1="${y(100)}" y2="${y(100)}"/>
        ${xIdx.map((i) => `<text class="axis-text" x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === dates.length - 1 ? "end" : "middle"}">${dateShort(dates[i])}</text>`).join("")}
        ${regions.map((r) => `<path class="series" stroke="var(--${r})" d="${IDX.series[r][tk].map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1)).join("")}"/>`).join("")}
        ${ends.map((e) => `<circle class="dot" r="4.5" cx="${x(dates.length - 1)}" cy="${e.y}" fill="var(--${e.r})"/><text class="end-label" x="${x(dates.length - 1) + 10}" y="${e.ly + 4}">${idxFmt.format(e.v)}</text>`).join("")}
        <g id="hover" style="display:none"><line class="crosshair" y1="${m.t}" y2="${m.t + ih}"/>${regions.map((r) => `<circle class="dot" r="5" fill="var(--${r})" data-r="${r}"/>`).join("")}</g>
        <rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" id="hit"/>
      </svg>`;

    const svg = el.querySelector("svg"), g = svg.querySelector("#hover"), tip = $("tooltip");
    const hit = svg.querySelector("#hit");
    const show = (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) / rect.width) * W;
      const i = Math.max(0, Math.min(dates.length - 1, Math.round(((px - m.l) / iw) * (dates.length - 1))));
      g.style.display = "";
      g.querySelector("line").setAttribute("x1", x(i)); g.querySelector("line").setAttribute("x2", x(i));
      g.querySelectorAll("circle").forEach((c) => { c.setAttribute("cx", x(i)); c.setAttribute("cy", y(IDX.series[c.dataset.r][tk][i])); });
      tip.innerHTML = `<div class="t-title">${dateLong(dates[i])}</div>` + regions.map((r) => {
        const v = IDX.series[r][tk][i], b = IDX.breadth[r][i];
        return `<div class="t-row"><span><span class="sw" style="background:var(--${r})"></span>${REGION_LABEL[r]}</span><b>${idxFmt.format(v)}</b></div>` +
          (i > 0 ? `<div class="t-row muted small"><span>&nbsp;&nbsp;&nbsp;▲ ${intFmt.format(b[0])} · ▼ ${intFmt.format(b[1])}</span></div>` : "");
      }).join("");
      placeTip(ev);
    };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", () => { g.style.display = "none"; tip.hidden = true; });
  }

  function placeTip(ev) {
    const tip = $("tooltip");
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = ev.clientX + 14, top = ev.clientY - r.height - 10;
    if (left + r.width > innerWidth - 8) left = ev.clientX - r.width - 14;
    if (top < 8) top = ev.clientY + 16;
    tip.style.left = left + "px"; tip.style.top = top + "px";
  }

  // ---------- Hausses / baisses ----------
  // Image de remplacement originale (silhouette de carte), en SVG
  const PLACEHOLDER = "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 245 342"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b2533"/><stop offset="1" stop-color="#101820"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0c24b" stop-opacity=".55"/><stop offset="1" stop-color="#e63946" stop-opacity=".55"/></linearGradient></defs><rect x="3" y="3" width="239" height="336" rx="16" fill="url(#g)" stroke="url(#b)" stroke-width="5"/><rect x="22" y="22" width="201" height="298" rx="9" fill="none" stroke="#ffffff" stroke-opacity=".08" stroke-width="3"/><path d="M62 206l30-28 24 17 28-40 22 13 20-30" fill="none" stroke="#9aa6b5" stroke-opacity=".55" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M180 70l7 17 17 7-17 7-7 17-7-17-17-7 17-7z" fill="#f0c24b" fill-opacity=".6"/><text x="122.5" y="268" text-anchor="middle" font-family="DM Sans,Arial,sans-serif" font-size="19" font-weight="600" fill="#9aa6b5">Image indisponible</text></svg>`);

  // Sources d'image dans l'ordre : TCGdex, puis base de secours, puis remplacement
  function imgSources(c, large) {
    const out = [];
    if (c.img) out.push(D.imgBase + c.img + (large ? "/high.webp" : "/low.webp"));
    if (c.alt) {
      const kind = c.alt.slice(0, 1), v = c.alt.slice(2);
      if (kind === "p") out.push(`https://images.pokemontcg.io/${v}${large ? "_hires" : ""}.png`);
      else if (kind === "s") out.push(`https://images.scrydex.com/pokemon/${v}/${large ? "large" : "small"}`);
      else if (kind === "t") out.push(D.imgBase + v + (large ? "/high.webp" : "/low.webp"));
    }
    return out;
  }
  function imgTag(c, cls, large) {
    const [first, ...rest] = imgSources(c, large);
    const alt = large ? esc(c.n) : "";
    if (!first) return `<img class="${cls} ph" alt="${alt}" src="${PLACEHOLDER}">`;
    return `<img class="${cls}" loading="lazy" decoding="async" alt="${alt}" src="${esc(first)}" data-next="${esc(rest.join("|"))}">`;
  }
  // En cas d'erreur de chargement, on passe à la source suivante
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || img.src === PLACEHOLDER) return;
    const next = (img.dataset.next || "").split("|").filter(Boolean);
    if (next.length) { img.dataset.next = next.slice(1).join("|"); img.src = next[0]; }
    else { img.classList.add("ph"); img.src = PLACEHOLDER; }
  }, true);

  function thumb(c) { return imgTag(c, "thumb", false); }
  function subline(c) {
    return [c.s, c.no ? "n° " + c.no : null, c.v].filter(Boolean).map(esc).join(" · ");
  }
  const ANOM_TEXT = {
    x: "prix américain et européen très différents (plus de ×3) : variante ou état sans doute différent selon le site",
    du: "prix TCGplayer partagé avec une autre carte (correspondance douteuse)",
    de: "prix Cardmarket partagé avec une autre carte (correspondance douteuse)",
    su: "prix TCGplayer multiplié ou divisé par plus de 3 en un jour",
    se: "prix Cardmarket multiplié ou divisé par plus de 3 en un jour",
  };
  function anomBadge(c) {
    if (!c.a) return "";
    const mine = state.region === "us" ? ["du", "su"] : ["de", "se"];
    const warn = c.a.filter((a) => mine.includes(a));
    return (warn.length ? `<span class="badge warn" title="Prix à vérifier : ${esc(warn.map((a) => ANOM_TEXT[a]).join(" ; "))}">⚠</span>` : "") +
      (isGap(c) ? `<span class="badge gap" title="${esc(ANOM_TEXT.x)}">US ≠ EU</span>` : "");
  }
  function anomText(c) {
    return (c.a || []).map((a) => ANOM_TEXT[a]).join(" ; ");
  }

  function moverRow(c, rank) {
    const p = selPrice(c), ch = change(c);
    const alt = convert(native(c, state.region), REGION_CUR[state.region], other(state.cur));
    return `<li data-id="${esc(c.id)}" tabindex="0">
      <span class="rk">${rank}</span>${thumb(c)}
      <span class="cname"><div class="n">${esc(c.n)}${anomBadge(c)}</div><div class="m">${subline(c)}</div></span>
      <span class="price"><div class="p1">${money(p, state.cur)}</div><div class="p2">${money(alt, other(state.cur))}</div></span>
      <span class="pill ${dirClass(ch)}">${arrow(ch)}${pct(ch)}</span>
    </li>`;
  }

  function renderMovers() {
    const refDate = D.refs[state.period];
    if (!refDate) {
      const msg = `<li class="empty"><strong>Historique en construction</strong>Les variations sur ${PERIOD_LABEL[state.period]} apparaîtront automatiquement quand le dépôt contiendra assez de jours de prix (premier relevé : ${dateLong(IDX.dates[0])}).</li>`;
      $("gainers").innerHTML = msg; $("losers").innerHTML = msg;
      $("upCount").textContent = ""; $("downCount").textContent = "";
      return;
    }
    const movers = D.cards.filter(passesMove);
    const gain = movers.filter((c) => change(c) > 0).sort((a, b) => change(b) - change(a));
    const lose = movers.filter((c) => change(c) < 0).sort((a, b) => change(a) - change(b));
    const empty = `<li class="empty">Aucune carte ne correspond aux filtres.</li>`;
    $("gainers").innerHTML = gain.slice(0, 15).map((c, i) => moverRow(c, i + 1)).join("") || empty;
    $("losers").innerHTML = lose.slice(0, 15).map((c, i) => moverRow(c, i + 1)).join("") || empty;
    const since = `depuis le ${dateShort(refDate)}`;
    $("upCount").textContent = `${intFmt.format(gain.length)} cartes en hausse ${since}`;
    $("downCount").textContent = `${intFmt.format(lose.length)} cartes en baisse ${since}`;
  }

  // ---------- Classement ----------
  function priceCell(c, region) {
    const n = native(c, region);
    if (n == null) return `<td class="num na">—</td>`;
    const cls = region === state.region ? "sel" : "";
    return `<td class="num"><div class="${cls}">${money(convert(n, REGION_CUR[region], state.cur), state.cur)}</div><div class="alt">${money(convert(n, REGION_CUR[region], other(state.cur)), other(state.cur))}</div></td>`;
  }

  function renderRank() {
    const q = $("search").value.trim().toLowerCase();
    let list = D.cards.filter(passesBase);
    if (q) list = list.filter((c) => (c.n + " " + (c.s || "") + " " + (c.no || "")).toLowerCase().includes(q));
    list.sort((a, b) => selPrice(b) - selPrice(a));
    $("rankNote").textContent = `${intFmt.format(list.length)} cartes · triées par prix ${REGION_LABEL[state.region] === "Europe" ? "européen" : "américain"} · ${TRANCHE_LABEL[state.tranche]} · variation sur ${PERIOD_LABEL[state.period]}`;
    const rows = list.slice(0, rankLimit).map((c, i) => {
      const ch = change(c), l = liq(c);
      return `<tr data-id="${esc(c.id)}" tabindex="0">
        <td class="num muted">${i + 1}</td>
        <td><div class="cell-card">${thumb(c)}<div class="cname"><div class="n">${esc(c.n)}${anomBadge(c)}</div><div class="m">${subline(c)}</div></div></div></td>
        ${priceCell(c, "us")}${priceCell(c, "eu")}
        <td class="num">${ch == null ? '<span class="na">—</span>' : `<span class="pill ${dirClass(ch)}">${arrow(ch)}${pct(ch)}</span>`}</td>
        <td><span class="liq" title="Liquidité ${l}/100"><span class="liq-bar"><span style="width:${l}%"></span></span>${l >= 75 ? "Élevée" : l >= 50 ? "Moyenne" : "Faible"}</span></td>
      </tr>`;
    }).join("");
    $("rankBody").innerHTML = rows || `<tr><td colspan="6" class="muted" style="text-align:center;padding:30px">Aucune carte ne correspond aux filtres.</td></tr>`;
    $("moreBtn").parentElement.style.display = list.length > rankLimit ? "" : "none";
  }

  // ---------- Fiche détaillée ----------
  function openCard(id) {
    const c = D.cards.find((x) => x.id === id);
    if (!c) return;
    const line = (region) => {
      const n = native(c, region);
      if (n == null) return `<dt>${REGION_LABEL[region]}</dt><dd class="muted">Pas de prix</dd>`;
      const cur = REGION_CUR[region];
      const chs = ["1", "7", "30"].map((p) => { const v = change(c, region, p); return `${p} j : <span class="delta ${dirClass(v)}">${pct(v)}</span>`; }).join(" · ");
      return `<dt>${REGION_LABEL[region]}</dt><dd><b>${money(n, cur)}</b> <span class="muted">(${money(convert(n, cur, other(cur)), other(cur))})</span><br><span class="small">${chs}</span><br><span class="small muted">Liquidité ${liq(c, region)}/100</span></dd>`;
    };
    $("dlgBody").innerHTML = `
      ${imgTag(c, "big", true)}
      <div>
        <h3 id="dlgTitle">${esc(c.n)}</h3>
        <div class="muted">${subline(c)}</div>
        <dl>
          ${c.r ? `<dt>Rareté</dt><dd>${esc(c.r)}</dd>` : ""}
          ${line("us")}${line("eu")}
        </dl>
        ${c.a ? `<p class="note">${c.a.some((a) => a !== "x") ? "⚠ Prix à vérifier" : "À noter"} : ${esc(anomText(c))}.</p>` : ""}
        ${c.pid ? `<p class="small"><a class="btn ghost link" href="https://www.tcgplayer.com/product/${encodeURIComponent(c.pid)}" target="_blank" rel="noopener">Voir sur TCGplayer ↗</a></p>` : ""}
      </div>`;
    $("cardDialog").showModal();
  }

  // ---------- Événements ----------
  function bind() {
    document.querySelectorAll(".seg").forEach((seg) => seg.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const key = seg.dataset.key;
      if (key === "cur" && b.dataset.v !== state.cur) {
        // garde un prix minimum équivalent dans la nouvelle devise
        state.minPrice = Math.round(convert(state.minPrice, state.cur, b.dataset.v) * 100) / 100;
      }
      state[key] = b.dataset.v; rankLimit = PAGE; render();
    }));
    $("minPrice").addEventListener("change", (e) => { state.minPrice = Math.max(0, parseFloat(e.target.value) || 0); rankLimit = PAGE; render(); });
    $("minLiq").addEventListener("change", (e) => { state.minLiq = +e.target.value; rankLimit = PAGE; render(); });
    $("hideAnom").addEventListener("change", (e) => { state.hideAnom = e.target.checked; rankLimit = PAGE; render(); });
    let t; $("search").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { rankLimit = PAGE; renderRank(); }, 150); });
    $("moreBtn").addEventListener("click", () => { rankLimit += PAGE; renderRank(); });
    const open = (e) => { const el = e.target.closest("[data-id]"); if (el) openCard(el.dataset.id); };
    ["gainers", "losers", "rankBody"].forEach((id) => {
      $(id).addEventListener("click", open);
      $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") open(e); });
    });
    $("cardDialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderIndex, 120); });
  }

  // ---------- Démarrage ----------
  Promise.all([fetch("data/latest.json", { cache: "no-cache" }).then((r) => r.json()), fetch("data/index.json", { cache: "no-cache" }).then((r) => r.json())])
    .then(([latest, index]) => {
      D = latest; IDX = index;
      $("subtitle").textContent = `Prix du ${dateLong(D.date)} · mise à jour quotidienne`;
      $("navFx").textContent = `1 $ = ${D.fx.toLocaleString("fr-FR", { maximumFractionDigits: 4 })} €`;
      $("foot").innerHTML = `HOLOCOTE · données : TCGdex (TCGplayer, Cardmarket), images complémentaires Pokémon TCG API · taux BCE via Frankfurter · ${intFmt.format(D.tracked)} cartes avec prix, dont ${intFmt.format(D.cards.length)} au-dessus de 0,50 $ publiées ici · ${intFmt.format(D.flagged)} anomalies signalées · généré le ${new Date(D.generated).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.`;
      bind();
      render();
    })
    .catch((err) => {
      $("subtitle").textContent = "Impossible de charger les données.";
      console.error(err);
    });
})();
