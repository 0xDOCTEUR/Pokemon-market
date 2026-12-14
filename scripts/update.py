#!/usr/bin/env python3
"""
Mise à jour quotidienne du dashboard du marché des cartes Pokémon.

Étapes :
  1. Récupère la liste de toutes les cartes sur l'API TCGdex, puis le détail
     (avec les prix) de chaque carte.
  2. Récupère le taux de change USD -> EUR (BCE, via Frankfurter).
  3. Sauvegarde un instantané du jour dans data/history/AAAA-MM-JJ.csv.
  4. Recalcule l'indice du marché à partir de tout l'historique.
  5. Écrit les fichiers lus par le site : site/data/latest.json et site/data/index.json.

Aucune dépendance externe : uniquement la bibliothèque standard de Python.
Usage :
  python scripts/update.py            # récupère les prix puis construit le site
  python scripts/update.py --build    # reconstruit le site sans rien télécharger
  python scripts/update.py --images   # met à jour les images de secours puis reconstruit
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import csv
import datetime as dt
import json
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HISTORY = ROOT / "data" / "history"
META_FILE = ROOT / "data" / "cards_meta.json"
FX_FILE = ROOT / "data" / "fx.json"
ALT_IMG_FILE = ROOT / "data" / "alt_images.json"
LANG_IMG_FILE = ROOT / "data" / "lang_images.json"
OTHER_LANGS = ["fr", "de", "es", "it", "pt"]
# Images de secours : données ouvertes du projet Pokémon TCG API (hébergées sur GitHub)
PTCG_DATA = "https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master"
SITE_DATA = ROOT / "site" / "data"

API = "https://api.tcgdex.net/v2/en"
FX_API = "https://api.frankfurter.dev/v1/latest?from=USD&to=EUR"
IMG_PREFIX = "https://assets.tcgdex.net/"
USER_AGENT = "pokemon-market-dashboard/1.0 (+GitHub Actions)"

WORKERS = 16
RETRIES = 4

# Une carte apparaît sur le site si son prix (US ou EU, converti en $) atteint ce seuil.
# En dessous, elle reste dans l'historique mais n'alourdit pas la page.
SITE_MIN_PRICE_USD = 0.50

# Panier de l'indice : cartes assez chères et assez liquides pour être fiables.
INDEX_MIN_PRICE = 1.0
INDEX_MIN_LIQ = 50
# Une variation journalière hors de [÷3, ×3] est considérée comme une anomalie
# et la carte est exclue du calcul de l'indice ce jour-là.
INDEX_MAX_RATIO = 3.0

TRANCHES = {"t1": (0, 100), "t2": (100, 1000), "t3": (1000, float("inf"))}

# Au-delà de cet écart entre le prix US (converti) et le prix EU, la carte est
# signalée comme anomalie probable (mauvaise correspondance de produit).
CROSS_MARKET_MAX_RATIO = 3.0

# Ordre de préférence de la variante TCGplayer retenue comme « prix de référence ».
TCG_VARIANTS = [
    "holofoil", "normal", "unlimited-holofoil", "unlimited",
    "1st-edition-holofoil", "1st-edition", "reverse-holofoil",
]
VARIANT_LABELS = {
    "holofoil": "Holo", "normal": "Normale", "unlimited-holofoil": "Holo Unlimited",
    "unlimited": "Unlimited", "1st-edition-holofoil": "Holo 1re édition",
    "1st-edition": "1re édition", "reverse-holofoil": "Reverse Holo",
}


# --------------------------------------------------------------------------- #
# Téléchargement
# --------------------------------------------------------------------------- #
def http_json(url: str, timeout: int = 30):
    last = None
    for attempt in range(RETRIES):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:  # introuvable : inutile de réessayer
                raise RuntimeError(f"Introuvable : {url}") from e
            last = e
            time.sleep(1.5 * (attempt + 1))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Échec après {RETRIES} essais : {url} ({last})")


def num(x) -> float | None:
    try:
        v = float(x)
        return v if v > 0 else None
    except (TypeError, ValueError):
        return None


def extract_us(tcg: dict | None):
    """Prix TCGplayer (USD) de la variante de référence + score de liquidité 0-100."""
    if not tcg:
        return None
    chosen = None
    for key in TCG_VARIANTS:
        v = tcg.get(key)
        if isinstance(v, dict) and num(v.get("marketPrice")):
            chosen = key
            break
    if not chosen:
        for key in TCG_VARIANTS:
            v = tcg.get(key)
            if isinstance(v, dict) and num(v.get("midPrice")):
                chosen = key
                break
    if not chosen:
        return None
    v = tcg[chosen]
    market, low, mid = num(v.get("marketPrice")), num(v.get("lowPrice")), num(v.get("midPrice"))
    price = market or mid
    liq = 0
    if market:
        liq += 40  # prix de marché = basé sur des ventes réelles récentes
    if low:
        liq += 20  # au moins une offre en vente
    if low and price and low / price >= 0.5:
        liq += 20  # écart offre / marché serré
    if mid and price and 0.5 <= mid / price <= 2:
        liq += 20  # prix médian cohérent avec le marché
    return {"price": round(price, 2), "liq": liq, "variant": chosen,
            "pid": v.get("productId")}


def extract_eu(cm: dict | None):
    """Prix Cardmarket (EUR, tendance) + score de liquidité 0-100."""
    if not cm:
        return None
    trend, avg = num(cm.get("trend")), num(cm.get("avg"))
    price = trend or avg
    if not price:
        return None
    liq = 0
    if num(cm.get("avg1")):
        liq += 25  # ventes sur les dernières 24 h
    if num(cm.get("avg7")):
        liq += 25  # ventes sur 7 jours
    if num(cm.get("avg30")):
        liq += 25  # ventes sur 30 jours
    low = num(cm.get("low"))
    if low and low / price >= 0.4:
        liq += 25  # offre la plus basse cohérente avec la tendance
    return {"price": round(price, 2), "liq": liq, "pid": cm.get("idProduct")}


def fetch_card(card_id: str):
    try:
        d = http_json(f"{API}/cards/{urllib.parse.quote(card_id, safe='')}")
    except RuntimeError as e:
        return card_id, None, str(e)
    pricing = d.get("pricing") or {}
    us = extract_us(pricing.get("tcgplayer"))
    eu = extract_eu(pricing.get("cardmarket"))
    s = d.get("set") or {}
    meta = {
        "n": d.get("name"),
        "s": s.get("name"),
        "sid": s.get("id"),
        "no": d.get("localId"),
        "r": d.get("rarity"),
        "img": (d.get("image") or "").replace(IMG_PREFIX, ""),
        "cm": eu["pid"] if eu else None,
    }
    return card_id, {"us": us, "eu": eu, "meta": meta}, None


def fetch_fx(today: str) -> float:
    fx = json.loads(FX_FILE.read_text()) if FX_FILE.exists() else {}
    try:
        rate = float(http_json(FX_API)["rates"]["EUR"])
        fx[today] = rate
        FX_FILE.write_text(json.dumps(dict(sorted(fx.items())), indent=0))
        return rate
    except Exception as e:  # noqa: BLE001
        if fx:
            last = sorted(fx)[-1]
            print(f"! Taux de change indisponible ({e}), on garde celui du {last}")
            return fx[last]
        print(f"! Taux de change indisponible ({e}), valeur par défaut 0.92")
        return 0.92


def fetch_all(today: str):
    print("→ Liste des cartes…")
    ids = [c["id"] for c in http_json(f"{API}/cards", timeout=120)]
    print(f"  {len(ids)} cartes")
    meta = json.loads(META_FILE.read_text()) if META_FILE.exists() else {}
    rows, errors, done = [], 0, 0
    t0 = time.time()
    with cf.ThreadPoolExecutor(WORKERS) as ex:
        for card_id, res, err in ex.map(fetch_card, ids):
            done += 1
            if err:
                errors += 1
            elif res["us"] or res["eu"]:
                meta[card_id] = res["meta"]
                us, eu = res["us"] or {}, res["eu"] or {}
                if us.get("variant"):
                    meta[card_id]["v"] = VARIANT_LABELS.get(us["variant"], us["variant"])
                    meta[card_id]["pid"] = us.get("pid")
                rows.append([card_id, us.get("price", ""), eu.get("price", ""),
                             us.get("liq", ""), eu.get("liq", "")])
            if done % 2000 == 0:
                print(f"  {done}/{len(ids)} ({time.time() - t0:.0f}s, {errors} erreurs)")
    print(f"  terminé en {time.time() - t0:.0f}s : {len(rows)} cartes avec prix, {errors} erreurs")
    if errors > 0.2 * len(ids):
        sys.exit(f"Trop d'erreurs ({errors}/{len(ids)}) : l'instantané n'est pas enregistré.")
    if len(rows) < 1000:
        sys.exit("Moins de 1000 cartes avec prix : anomalie de l'API, instantané non enregistré.")

    rows.sort(key=lambda r: r[0])
    HISTORY.mkdir(parents=True, exist_ok=True)
    with open(HISTORY / f"{today}.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "usd", "eur", "liq_us", "liq_eu"])
        w.writerows(rows)
    META_FILE.write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":"), sort_keys=True))
    fetch_alt_images(meta)


# --------------------------------------------------------------------------- #
# Images de secours (quand TCGdex n'a pas d'image ou qu'elle est cassée)
# --------------------------------------------------------------------------- #
def _norm_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return "".join(ch for ch in s if ch.isalnum())


def _norm_words(s: str) -> list[str]:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return "".join(ch if ch.isalnum() else " " for ch in s).split()


def _norm_num(s: str) -> str:
    s = (s or "").strip().upper()
    head = s.rstrip("0123456789")
    tail = s[len(head):]
    return head + (tail.lstrip("0") or ("0" if tail else ""))


def _encode_img(url: str) -> str | None:
    if url.startswith("https://images.pokemontcg.io/") and url.endswith(".png"):
        return "p:" + url[len("https://images.pokemontcg.io/"):-4]
    if url.startswith("https://images.scrydex.com/pokemon/") and url.endswith("/small"):
        return "s:" + url[len("https://images.scrydex.com/pokemon/"):-6]
    return None


def fetch_alt_images(meta: dict) -> None:
    """Associe chaque carte TCGdex à son image dans la base Pokémon TCG API
    (même numéro et même nom). Le résultat est gardé dans data/alt_images.json ;
    en cas d'échec, l'ancien fichier est conservé."""
    try:
        sets = http_json(f"{PTCG_DATA}/sets/en.json", timeout=60)

        def get(st):
            return st["id"], http_json(f"{PTCG_DATA}/cards/en/{st['id']}.json", timeout=60)

        with cf.ThreadPoolExecutor(8) as ex:
            ptcg = dict(ex.map(get, sets))
    except Exception as e:  # noqa: BLE001
        print(f"! Images de secours indisponibles ({e}), on garde les précédentes")
        return

    index: dict[tuple, list] = {}
    for set_id, cards in ptcg.items():
        for c in cards:
            code = _encode_img((c.get("images") or {}).get("small", ""))
            if code:
                index.setdefault((_norm_num(c.get("number")), _norm_name(c.get("name"))), []).append((set_id, code))

    # Pour chaque extension TCGdex, l'extension Pokémon TCG API qui lui correspond le plus souvent
    votes: dict[str, dict] = {}
    cands_of = {}
    for cid, m in meta.items():
        cands = index.get((_norm_num(m.get("no")), _norm_name(m.get("n"))), [])
        cands_of[cid] = cands
        for set_id, _ in cands:
            v = votes.setdefault(m.get("sid"), {})
            v[set_id] = v.get(set_id, 0) + 1
    # Extension retenue seulement si elle réunit au moins la moitié des concordances
    best = {}
    for sid, v in votes.items():
        top = max(v, key=v.get)
        if v[top] >= 0.5 * sum(v.values()):
            best[sid] = top

    # Extensions sans correspondance par numéro : rapprochement par le nom de l'extension
    ptcg_names = {st["id"]: set(_norm_words(st["name"])) for st in sets}
    for sid, set_name in {m.get("sid"): m.get("s") for m in meta.values()}.items():
        if sid in best or not set_name:
            continue
        words = set(_norm_words(set_name))
        scored = [(len(words & w) / len(words | w), pid) for pid, w in ptcg_names.items() if w]
        if scored:
            score, pid = max(scored)
            if score >= 0.6:
                best[sid] = pid
    by_name: dict[str, dict] = {}
    for set_id, cards in ptcg.items():
        names: dict[str, list] = {}
        for c in cards:
            code = _encode_img((c.get("images") or {}).get("small", ""))
            if code:
                names.setdefault(_norm_name(c.get("name")), []).append(code)
        by_name[set_id] = names

    out = {}
    for cid, cands in cands_of.items():
        if not cands:
            # dernier recours : nom unique dans l'extension correspondante
            same = by_name.get(best.get(meta[cid].get("sid")), {}).get(_norm_name(meta[cid].get("n")), [])
            if len(same) == 1:
                out[cid] = same[0]
            continue
        pref = [code for set_id, code in cands if set_id == best.get(meta[cid].get("sid"))]
        if pref:
            out[cid] = pref[0]
        else:
            same = by_name.get(best.get(meta[cid].get("sid")), {}).get(_norm_name(meta[cid].get("n")), [])
            if len(same) == 1:
                out[cid] = same[0]
    # Cartes toujours sans image : image TCGdex dans une autre langue (gardée en cache)
    lang = json.loads(LANG_IMG_FILE.read_text()) if LANG_IMG_FILE.exists() else {}
    todo = [cid for cid, m in meta.items() if not m.get("img") and cid not in out and cid not in lang]

    def other_lang(cid):
        for lg in OTHER_LANGS:
            try:
                d = http_json(f"https://api.tcgdex.net/v2/{lg}/cards/{urllib.parse.quote(cid, safe='')}")
            except RuntimeError:
                continue
            if d.get("image"):
                return cid, "t:" + d["image"].replace(IMG_PREFIX, "")
        return cid, ""  # rien trouvé : mémorisé pour ne pas redemander chaque jour

    with cf.ThreadPoolExecutor(WORKERS) as ex:
        for cid, code in ex.map(other_lang, todo):
            lang[cid] = code
    LANG_IMG_FILE.write_text(json.dumps(lang, separators=(",", ":"), sort_keys=True))
    for cid, code in lang.items():
        if code and cid not in out:
            out[cid] = code
    ALT_IMG_FILE.write_text(json.dumps(out, separators=(",", ":"), sort_keys=True))
    print(f"→ Images de secours : {len(out)} cartes associées")

# --------------------------------------------------------------------------- #
# Construction des données du site
# --------------------------------------------------------------------------- #
def load_snapshot(path: Path) -> dict:
    out = {}
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            out[r["id"]] = (num(r["usd"]), num(r["eur"]),
                            int(r["liq_us"] or 0), int(r["liq_eu"] or 0))
    return out


def snapshot_dates() -> list[str]:
    return sorted(p.stem for p in HISTORY.glob("*.csv"))


def pick_past(dates: list[str], today: str, days: int, slack: int) -> str | None:
    """Instantané le plus récent daté d'au moins `days` jours avant aujourd'hui
    (et d'au plus `days + slack` jours), pour tolérer un jour manqué."""
    t = dt.date.fromisoformat(today)
    lo, hi = t - dt.timedelta(days=days + slack), t - dt.timedelta(days=days)
    cands = [d for d in dates if lo <= dt.date.fromisoformat(d) <= hi]
    return cands[-1] if cands else None


def pct(now, before):
    if now and before:
        return round((now / before - 1) * 100, 2)
    return None


def find_anomalies(snap: dict, meta: dict, fx: float) -> dict:
    """Repère les prix peu fiables d'un instantané.
    x  = écart entre le prix US (converti) et le prix EU supérieur à ×3
         (simple information : souvent variante ou état différent selon le site)
    du / de = même produit TCGplayer / Cardmarket rattaché à plusieurs cartes
    (correspondance ambiguë dans la base de l'API) : prix US / EU peu fiable."""
    seen_us, seen_eu = {}, {}
    for cid, row in snap.items():
        m = meta.get(cid, {})
        if m.get("pid") and row[0]:
            seen_us.setdefault(m["pid"], set()).add(cid)
        if m.get("cm") and row[1]:
            seen_eu.setdefault(m["cm"], set()).add(cid)
    out: dict[str, list[str]] = {}
    for cid, (usd, eur, *_rest) in snap.items():
        if usd and eur:
            r = (eur / fx) / usd
            if r > CROSS_MARKET_MAX_RATIO or r < 1 / CROSS_MARKET_MAX_RATIO:
                out.setdefault(cid, []).append("x")
    for tag, seen in (("du", seen_us), ("de", seen_eu)):
        for ids in seen.values():
            if len(ids) > 1:
                for cid in ids:
                    out.setdefault(cid, []).append(tag)
    return out


def build_index(dates: list[str], meta: dict, fx_all: dict, fx_default: float):
    """Indice base 100, chaîné jour après jour, pondéré par les prix
    (somme des prix des cartes présentes les deux jours)."""
    series = {r: {k: [] for k in ["all", *TRANCHES]} for r in ("us", "eu")}
    breadth = {"us": [], "eu": []}
    level = {r: {k: 100.0 for k in ["all", *TRANCHES]} for r in ("us", "eu")}
    prev = None
    for d in dates:
        snap = load_snapshot(HISTORY / f"{d}.csv")
        bad = find_anomalies(snap, meta, fx_all.get(d, fx_default))
        for ri, region in enumerate(("us", "eu")):
            up = down = 0
            if prev is not None:
                sums = {k: [0.0, 0.0] for k in ["all", *TRANCHES]}
                for cid, row in snap.items():
                    p_now, liq = row[ri], row[2 + ri]
                    old = prev.get(cid)
                    if not old or ("du", "de")[ri] in bad.get(cid, ()):
                        continue
                    p_old, liq_old = old[ri], old[2 + ri]
                    if not (p_now and p_old) or p_old < INDEX_MIN_PRICE:
                        continue
                    if min(liq, liq_old) < INDEX_MIN_LIQ:
                        continue
                    ratio = p_now / p_old
                    if not (1 / INDEX_MAX_RATIO <= ratio <= INDEX_MAX_RATIO):
                        continue
                    up += ratio > 1.001
                    down += ratio < 0.999
                    keys = ["all"] + [k for k, (a, b) in TRANCHES.items() if a <= p_old < b]
                    for k in keys:
                        sums[k][0] += p_now
                        sums[k][1] += p_old
                for k, (s_now, s_old) in sums.items():
                    if s_old > 0:
                        level[region][k] *= s_now / s_old
            for k in level[region]:
                series[region][k].append(round(level[region][k], 3))
            breadth[region].append([up, down])
        prev = snap
    return {"dates": dates, "series": series, "breadth": breadth}


def build_site(today: str | None = None):
    dates = snapshot_dates()
    if not dates:
        sys.exit("Aucun instantané dans data/history : lancez d'abord la récupération.")
    today = today or dates[-1]
    meta = json.loads(META_FILE.read_text())
    alt_img = json.loads(ALT_IMG_FILE.read_text()) if ALT_IMG_FILE.exists() else {}
    fx_all = json.loads(FX_FILE.read_text()) if FX_FILE.exists() else {}
    fx = fx_all.get(today) or (fx_all[sorted(fx_all)[-1]] if fx_all else 0.92)

    now = load_snapshot(HISTORY / f"{today}.csv")
    past_dates = [d for d in dates if d < today]
    refs = {
        "1": pick_past(past_dates, today, 1, 3),
        "7": pick_past(past_dates, today, 7, 4),
        "30": pick_past(past_dates, today, 30, 7),
    }
    refs_snap = {k: load_snapshot(HISTORY / f"{d}.csv") if d else {} for k, d in refs.items()}

    anomalies_of = find_anomalies(now, meta, fx)
    cards = []
    flagged = 0
    for cid, (usd, eur, liq_us, liq_eu) in now.items():
        best_usd = max(usd or 0, (eur or 0) / fx)
        if best_usd < SITE_MIN_PRICE_USD:
            continue
        m = meta.get(cid, {})
        c = {
            "id": cid, "n": m.get("n"), "s": m.get("s"), "no": m.get("no"),
            "r": m.get("r"), "img": m.get("img") or None, "alt": alt_img.get(cid),
            "v": m.get("v"), "pid": m.get("pid"),
            "u": usd, "e": eur, "lu": liq_us, "le": liq_eu,
        }
        anomalies = list(anomalies_of.get(cid, []))
        # su / se = bond de plus de ×3 en un jour sur le marché US / EU : suspect
        old1 = refs_snap["1"].get(cid)
        if old1:
            for i, tag in ((0, "su"), (1, "se")):
                if old1[i] and now[cid][i]:
                    r = now[cid][i] / old1[i]
                    if r > INDEX_MAX_RATIO or r < 1 / INDEX_MAX_RATIO:
                        anomalies.append(tag)
        if anomalies:
            c["a"] = anomalies
            flagged += any(a != "x" for a in anomalies)
        for k, snap in refs_snap.items():
            old = snap.get(cid)
            c["u" + k] = pct(usd, old[0]) if old else None
            c["e" + k] = pct(eur, old[1]) if old else None
        cards.append({k: v for k, v in c.items() if v is not None})

    index = build_index(dates, meta, fx_all, fx)
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    latest = {
        "date": today,
        "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
        "fx": fx,
        "refs": refs,
        "tracked": len(now),
        "flagged": flagged,
        "imgBase": IMG_PREFIX,
        "cards": cards,
    }
    (SITE_DATA / "latest.json").write_text(
        json.dumps(latest, ensure_ascii=False, separators=(",", ":")))
    (SITE_DATA / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    print(f"→ Site : {len(cards)} cartes publiées, {len(dates)} jour(s) d'historique, "
          f"{flagged} anomalies signalées, références {refs}, 1 $ = {fx} €")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true", help="reconstruire sans télécharger")
    ap.add_argument("--images", action="store_true", help="mettre à jour les images de secours")
    ap.add_argument("--date", help="date de l'instantané (AAAA-MM-JJ), par défaut aujourd'hui (UTC)")
    a = ap.parse_args()
    today = a.date or dt.datetime.now(dt.timezone.utc).date().isoformat()
    if not (a.build or a.images):
        fx = fetch_fx(today)
        print(f"→ Taux de change : 1 $ = {fx} €")
        fetch_all(today)
        build_site(today)
    else:
        if a.images:
            fetch_alt_images(json.loads(META_FILE.read_text()))
        build_site(a.date)


if __name__ == "__main__":
    main()
