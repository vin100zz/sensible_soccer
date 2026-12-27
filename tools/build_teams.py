"""Extrait les vrais clubs, sélections et joueurs des données de fmastra pour Sensible Opus.

Usage : python tools/build_teams.py <dossier_fmastra> <dossier_public>

Produit dans <dossier_public> :
- teams.json : groupes d'équipes (championnats, autres clubs européens, sélections par
  confédération), équipes (noms, tenues domicile et extérieur, onze de départ en 4-4-2 et six
  remplaçants avec les caractéristiques utiles au jeu, notes de 1 à 20) et participants des compétitions
  (Ligue des champions, Coupe du monde, Euro) ;
- logos.webp : les écussons, rangés en grille dans l'ordre des équipes.

Participants des compétitions, d'après les règles et les données de fmastra :
- Ligue des champions : 36 clubs. Chaque association reçoit ses places directes selon son rang
  à l'indice UEFA (liste d'accès de config/monde.json) ; ses clubs sont pris dans l'ordre du
  dernier championnat complet de data/resultats_reels, sinon de leur coefficient UEFA. Les
  places restantes, celles des tours de qualification, vont aux meilleurs coefficients parmi
  les clubs qui y entrent.
- Coupe du monde : 32 sélections, les meilleures au classement FIFA de chaque confédération
  selon les quotas de fmastra (Europe 14, Amérique du Sud 5, Amérique du Nord 3, Afrique 5,
  Asie 4, Océanie 1).
- Euro : les 16 meilleures sélections européennes au classement FIFA (phase finale de fmastra).
"""
import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

from PIL import Image

# championnats retenus, dans l'ordre du menu : (DivisionUID, nom affiché, pays, association UEFA, 1re division)
LEAGUES = [
    ("16", "Ligue 1", "France", "FRA", True),
    ("17", "Ligue 2", "France", "FRA", False),
    ("11", "Premier League", "Angleterre", "ENG", True),
    ("67", "LaLiga", "Espagne", "ESP", True),
    ("32", "Serie A", "Italie", "ITA", True),
    ("22", "Bundesliga", "Allemagne", "GER", True),
    ("60", "Primeira Liga", "Portugal", "POR", True),
    ("29", "Eredivisie", "Pays-Bas", "NED", True),
    ("1", "Jupiler Pro League", "Belgique", "BEL", True),
    ("130286", "Süper Lig", "Turquie", "TUR", True),
]
# championnats dont data/resultats_reels donne une saison complète : code de ligue -> DivisionUID
REAL_LEAGUES = {"fr.1": "16", "en.1": "11", "es.1": "67", "it.1": "32", "de.1": "22"}
REAL_SEASON = "2025-26"
CL_CLUBS = 36
# clubs d'autres associations gardés en plus des participants, pour les matchs amicaux
OTHER_CLUBS = 24

# confédérations, dans l'ordre du menu, et places en Coupe du monde (QUOTAS de fmastra)
FEDERATIONS = [
    ("Europe", "Europe", 14),
    ("AmSud", "Amérique du Sud", 5),
    ("AmNord", "Amérique du Nord", 3),
    ("Afrique", "Afrique", 5),
    ("Asie", "Asie", 4),
    ("Oceanie", "Océanie", 1),
]
EURO_TEAMS = 16
# sélections gardées : celles du classement FIFA jusqu'à ce rang, et toujours les participants
NATIONS_MAX_RANK = 100
LOGO = 96
LOGO_COLS = 16

# postes du 4-4-2, dans l'ordre de la formation du jeu (vu de son propre but, de gauche à droite)
SLOTS = [
    ("GK", {"Goalkeeper": 1}),
    ("DL", {"DefenderLeft": 1, "WingbackLeft": 0.95}),
    ("DC", {"DefenderCentral": 1, "Sweeper": 0.95}),
    ("DC", {"DefenderCentral": 1, "Sweeper": 0.95}),
    ("DR", {"DefenderRight": 1, "WingbackRight": 0.95}),
    ("ML", {"MidfielderLeft": 1, "AttackingMidfielderLeft": 0.97, "WingbackLeft": 0.85}),
    ("MC", {"MidfielderCentral": 1, "DefensiveMidfielderCentral": 0.97, "AttackingMidfielderCentral": 0.95}),
    ("MC", {"MidfielderCentral": 1, "DefensiveMidfielderCentral": 0.97, "AttackingMidfielderCentral": 0.95}),
    ("MR", {"MidfielderRight": 1, "AttackingMidfielderRight": 0.97, "WingbackRight": 0.85}),
    ("ST", {"AttackerCentral": 1, "AttackingMidfielderCentral": 0.8, "AttackingMidfielderLeft": 0.75, "AttackingMidfielderRight": 0.75}),
    ("ST", {"AttackerCentral": 1, "AttackingMidfielderCentral": 0.8, "AttackingMidfielderLeft": 0.75, "AttackingMidfielderRight": 0.75}),
]

# remplaçants : un latéral, un central, deux milieux axiaux, un ailier et un attaquant ; pour un poste de côté, celui
# des deux qui convient le mieux
BENCH = [("DL", "DR"), ("DC",), ("MC",), ("MC",), ("ML", "MR"), ("ST",)]

# caractéristiques gardées : clé courte -> colonne du CSV
ATTRS = {
    "pac": "Pace",
    "acc": "Acceleration",
    "dri": "Dribbling",
    "fir": "FirstTouch",
    "pas": "Passing",
    "dec": "Decisions",
    "fin": "Finishing",
    "lon": "LongShots",
    "tck": "Tackling",
    "str": "Strength",
    "tec": "Technique",
    "agi": "Agility",
    "sta": "Stamina",
    "ref": "Reflexes",
    "han": "Handling",
    "one": "OneOnOnes",
    "kic": "Kicking",
}

PREFIXES = {"FC", "AS", "SC", "AC", "RC", "SL", "CF", "CD", "UD", "SD", "RCD", "OGC", "SM", "US", "ESTAC", "AJ", "KAA", "KRC",
            "KV", "RSC", "SV", "VfB", "VfL", "TSG", "SS", "SSC", "FK", "SK", "BV", "AZ", "PSV", "NEC", "1.", "R.", "CA", "GD", "SPAL"}


# codes consacrés, quand la règle générale donne autre chose
CODES = {
    "Borussia Dortmund": "BVB", "Inter Milan": "INT", "Lazio Rome": "LAZ", "Bergamo": "ATA",
    "Borussia M'gladbach": "BMG", "Bayer Leverkusen": "B04", "Man Utd": "MUN", "Real Betis": "BET",
    "Athletic Club": "ATH", "Naples": "NAP", "Milan AC": "MIL", "FC Bayern": "FCB", "Barcelona": "BAR",
    "Atlético": "ATM", "Lyon": "OL", "Marseille": "OM", "Saint-Étienne": "ASSE", "Paris FC": "PFC",
}


def read(path):
    with open(path, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=";"))


def plain(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def short_code(name):
    """Trois lettres pour le tableau d'affichage : « Man City » -> MCI, « Paris SG » -> PSG."""
    if name in CODES:
        return CODES[name]
    words = [w for w in plain(name).replace("'", "").replace("-", " ").replace(".", " ").split() if w]
    core = [w for w in words if w not in PREFIXES and w.upper() not in PREFIXES] or words
    if len(core) == 1:
        if core[0].isupper() and len(core[0]) <= 4 and len(words) == 1:
            return core[0][:3]
        return core[0][:3].upper()
    head = "".join(w[0] for w in core[:-1])[:2]
    last = core[-1]
    tail = last if last.isupper() and len(last) <= 3 else last[:3 - len(head)]
    return (head + tail)[:3].upper()


def num(v, default=10):
    try:
        return int(float(v))
    except ValueError:
        return default


def kit(row, side):
    if row.get(f"Has{side}KitData") != "True":
        return None
    shirt = row[f"{side}KitMajorColorRGB"] or "#8A9193"
    minor = row[f"{side}KitMinorColorRGB"] or shirt
    third = row[f"{side}KitThirdColorRGB"] or minor
    shorts = row[f"{side}ShortsMajorColorRGB"] if row.get(f"Has{side}ShortsData") == "True" else ""
    socks = row[f"{side}SocksMajorColorRGB"] if row.get(f"Has{side}SocksData") == "True" else ""
    return {
        "pattern": num(row[f"{side}KitID"], 1),
        "colors": [shirt.upper(), minor.upper(), third.upper()],
        "shorts": (shorts or shirt).upper(),
        "socks": (socks or shirt).upper(),
    }


def pick_eleven(squad):
    """Onze de départ : affectation gloutonne poste par poste, du meilleur couple au moins bon."""
    pairs = []
    for i, p in enumerate(squad):
        ca = num(p["CurrentAbility"], 1)
        for s, (_, cols) in enumerate(SLOTS):
            fit = max(num(p[f"Position_{c}"], 1) / 20 * w for c, w in cols.items())
            pairs.append((ca * fit ** 3, s, i))
    pairs.sort(reverse=True)
    slots = [None] * len(SLOTS)
    used = set()
    for _, s, i in pairs:
        if slots[s] is None and i not in used:
            slots[s] = i
            used.add(i)
    return [squad[i] if i is not None else None for i in slots]


def pick_bench(squad, used):
    """Remplaçants : le meilleur joueur restant pour chaque poste du banc, avec ce poste."""
    cols_of = dict(SLOTS)
    taken = set(used)
    bench = []
    for slots in BENCH:
        best = None
        for p in squad:
            if p["UID"] in taken:
                continue
            for s in slots:
                fit = max(num(p[f"Position_{c}"], 1) / 20 * w for c, w in cols_of[s].items())
                score = num(p["CurrentAbility"], 1) * fit ** 3
                if fit > 0.5 and (best is None or score > best[0]):
                    best = (score, s, p)
        if best:
            taken.add(best[2]["UID"])
            bench.append((best[1], best[2]))
    return bench


def player(p, slot):
    name = p["CommonName"].strip() or p["LastName"].strip() or p["Name"].split(",")[0].strip()
    out = {
        "name": name,
        "full": f"{p['FirstName'].strip()} {p['LastName'].strip()}".strip() or name,
        "num": num(p["SquadNumber"], 0),
        "pos": slot,
        "nat": p["Nation"].split("/")[0].strip(),
        "ca": num(p["CurrentAbility"], 1),
        "h": num(p["HeightCm"], 180),
    }
    out.update({k: num(p[c]) for k, c in ATTRS.items()})
    return out


def lineup(eleven, bench):
    """Onze dans l'ordre des postes puis remplaçants, numéros de maillot uniques."""
    used_numbers = set()
    players = []
    for slot, p in [*zip((s for s, _ in SLOTS), eleven), *bench]:
        pl = player(p, slot)
        if pl["num"] <= 0 or pl["num"] in used_numbers:
            pl["num"] = next(n for n in range(2, 99) if n not in used_numbers)
        used_numbers.add(pl["num"])
        players.append(pl)
    return {"players": players[:len(SLOTS)], "bench": players[len(SLOTS):]}


def club_team(r, eleven, bench, overrides):
    ov = overrides.get(r["UID"], {})
    short = ov.get("name") or r["ShortName"] or r["Name"]
    home = kit(r, "Home")
    if "home_kit_id" in ov and home:
        home["pattern"] = ov["home_kit_id"]
    return {
        "id": r["UID"],
        "name": short,
        "full": r["Name"],
        "code": short_code(short),
        "city": r["City"],
        "stadium": r["Stadium"],
        "rep": num(r["Reputation"], 0),
        "home": home or {"pattern": 1, "colors": ["#8A9193"] * 3, "shorts": "#8A9193", "socks": "#8A9193"},
        "away": kit(r, "Away"),
        **lineup(eleven, bench),
        "logo_path": f"web/clubs/TCM1_{r['UID']}.png",
    }


def real_tables(src):
    """Classement final de la dernière saison complète, par DivisionUID : UID des clubs du premier au dernier."""
    games = {}
    for m in read(src / "data/resultats_reels/clubs.csv"):
        if m["saison"] == REAL_SEASON and m["ligue"] in REAL_LEAGUES:
            games.setdefault(REAL_LEAGUES[m["ligue"]], []).append(m)
    tables = {}
    for div, ms in games.items():
        t = {}
        for m in ms:
            h, a, gh, ga = m["domicile"], m["exterieur"], int(m["buts_domicile"]), int(m["buts_exterieur"])
            for club, gf, gc in ((h, gh, ga), (a, ga, gh)):
                row = t.setdefault(club, [0, 0, 0])
                row[0] += 3 if gf > gc else 1 if gf == gc else 0
                row[1] += gf - gc
                row[2] += gf
        tables[div] = sorted(t, key=lambda c: (-t[c][0], -t[c][1], -t[c][2]))
    return tables


def champions_league(src, teams, league_rows, foreign, coef):
    """Les 36 clubs de la Ligue des champions, du meilleur coefficient au moins bon (ordre des chapeaux)."""
    access = json.loads((src / "config/monde.json").read_text(encoding="utf-8"))["europe"]["qualifications"]["liste_acces"]
    # le Liechtenstein, sans championnat, n'a pas de rang
    ranks = {r["Pays"]: int(r["Rang"]) for r in read(src / "data/classement_europe.csv") if r["Rang"]}
    tables = real_tables(src)
    by_uid = {t["id"]: i for i, t in enumerate(teams)}

    def ordered(assoc):
        top = [(div, ids) for div, ids in league_rows if div[3] == assoc and div[4]]
        if top:
            (div, ids), = top
            real = tables.get(div[0])
            if real:
                pos = {uid: k for k, uid in enumerate(real)}
                return sorted(ids, key=lambda i: (pos.get(teams[i]["id"], 99), -coef.get(teams[i]["id"], 0), -teams[i]["rep"]))
            return sorted(ids, key=lambda i: (-coef.get(teams[i]["id"], 0), -teams[i]["rep"]))
        return [by_uid[uid] for uid in foreign.get(assoc, []) if uid in by_uid]

    direct, candidates = [], []
    for assoc, rank in sorted(ranks.items(), key=lambda x: x[1]):
        places = next((a["places"] for a in access if a["rangs"][0] <= rank <= a["rangs"][1]), [])
        nd = sum(p.startswith("C1 L ") for p in places)
        nq = sum(p.startswith("C1 ") and not p.startswith("C1 L ") for p in places)
        clubs = ordered(assoc)
        direct += clubs[:nd]
        candidates += clubs[nd:nd + nq]
    candidates.sort(key=lambda i: -coef.get(teams[i]["id"], 0))
    chosen = direct + candidates[:CL_CLUBS - len(direct)]
    return sorted(chosen, key=lambda i: (-coef.get(teams[i]["id"], 0), -teams[i]["rep"]))


def national_teams(src, squads_by_nation, logo_files):
    """Les sélections : onze choisi parmi les joueurs de la nationalité. Un joueur capé ne joue que pour sa
    première nationalité ; un binational jamais sélectionné va d'abord à celle-ci, sinon à la sélection la mieux
    classée qui le retient."""
    rows = read(src / "data/nations.csv")
    fifa = {r["code"]: float(r["points"]) for r in read(src / "data/classement_fifa.csv")}
    feds = json.loads((src / "config/nations.json").read_text(encoding="utf-8"))
    rows = [r for r in rows if feds.get(r["code"], {}).get("active") and r["code"] in fifa]
    rows.sort(key=lambda r: -fifa[r["code"]])
    names = {}
    for r in rows:
        names[r["name"]] = r["code"]
        names[r["label"]] = r["code"]
    pools, primary = {}, {}
    for p in squads_by_nation:
        codes = [names[n.strip()] for n in p["Nation"].split("/") if n.strip() in names]
        if not codes:
            continue
        primary[p["UID"]] = codes[0]
        # un joueur déjà sélectionné est lié à sa première nationalité
        if num(p["InternationalCaps"], 0) > 0:
            codes = codes[:1]
        for c in dict.fromkeys(codes):
            pools.setdefault(c, []).append(p)
    for c in pools:
        pools[c].sort(key=lambda p: -num(p["CurrentAbility"], 0))
    excluded = {r["code"]: set() for r in rows}
    picks = {}
    for _ in range(20):
        for r in rows:
            c = r["code"]
            pool = [p for p in pools.get(c, []) if p["UID"] not in excluded[c]][:40]
            picks[c] = pick_eleven(pool)
        holders = {}
        for r in rows:
            for p in picks[r["code"]]:
                if p is not None:
                    holders.setdefault(p["UID"], []).append(r["code"])
        conflicts = 0
        for uid, codes in holders.items():
            if len(codes) < 2:
                continue
            keep = primary[uid] if primary[uid] in codes else codes[0]
            for c in codes:
                if c != keep:
                    excluded[c].add(uid)
                    conflicts += 1
        if not conflicts:
            break
    # le banc se compose ensuite, sans joueur déjà pris et chacun pour sa première nationalité
    busy = {p["UID"] for r in rows for p in picks[r["code"]] if p is not None}
    out = []
    for rank, r in enumerate(rows, 1):
        eleven = picks[r["code"]]
        if any(p is None for p in eleven):
            continue
        fed = feds[r["code"]]["federation"]
        out.append({
            "id": f"N-{r['code']}",
            "name": r["name"],
            "full": r["label"],
            "code": r["code"],
            "city": "",
            "stadium": "",
            "rep": round(fifa[r["code"]]),
            "home": kit(r, "Home") or {"pattern": 1, "colors": ["#8A9193"] * 3, "shorts": "#8A9193", "socks": "#8A9193"},
            "away": kit(r, "Away"),
            **lineup(eleven, pick_bench([p for p in pools[r["code"]] if primary[p["UID"]] == r["code"]][:80], busy)),
            "nation": r["code"],
            "fed": fed,
            "fifaRank": rank,
            "logo_path": f"web/nations/{logo_files[r['code']]}.png" if r["code"] in logo_files else "",
        })
    return out


def main():
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    clubs_csv = read(src / "data/clubs.csv")
    overrides = json.loads((src / "data/club_overrides.json").read_text(encoding="utf-8"))
    players_csv = [p for p in read(src / "data/players.csv") if p["IsPlayerStaff"] != "True" and p["GenderCode"] in ("0", "")]
    by_club = {}
    for p in players_csv:
        by_club.setdefault(p["ClubUID"], []).append(p)

    def eleven_of(uid):
        squad = sorted(by_club.get(uid, []), key=lambda p: -num(p["CurrentAbility"], 0))
        return pick_eleven(squad[:30])

    def bench_of(uid, eleven):
        squad = sorted(by_club.get(uid, []), key=lambda p: -num(p["CurrentAbility"], 0))
        return pick_bench(squad[:40], {p["UID"] for p in eleven})

    leagues = []
    league_rows = []
    teams = []
    for div in LEAGUES:
        rows = [r for r in clubs_csv if r["DivisionUID"] == div[0] and r["IsWomen"] == "False"]
        rows.sort(key=lambda r: -num(r["Reputation"], 0))
        ids = []
        for r in rows:
            eleven = eleven_of(r["UID"])
            if any(p is None for p in eleven):
                print(f"effectif incomplet, ignoré : {r['Name']}")
                continue
            teams.append(club_team(r, eleven, bench_of(r["UID"], eleven), overrides))
            ids.append(len(teams) - 1)
        leagues.append({"name": div[1], "country": div[2], "kind": "league", "teams": ids})
        league_rows.append((div, ids))

    # coefficient UEFA des clubs : somme des cinq dernières saisons
    coef_rows = read(src / "data/coefficients_clubs.csv")
    coef = {}
    for r in coef_rows:
        coef[r["UID"]] = sum(float(v) for k, v in r.items() if k.isdigit() and v)
    by_name = {plain(r["Club"]).lower(): coef[r["UID"]] for r in coef_rows}
    for t in teams:
        if t["id"] not in coef:
            v = by_name.get(plain(t["full"]).lower()) or by_name.get(plain(t["name"]).lower())
            if v:
                coef[t["id"]] = v

    # clubs des autres associations, dans l'ordre de leur coefficient
    ours = {d[3] for d in LEAGUES}
    clubs_by_uid = {r["UID"]: r for r in clubs_csv}
    foreign = {}
    foreign_ids = []
    for r in sorted(coef_rows, key=lambda r: -coef[r["UID"]]):
        if r["Pays"] in ours or r["UID"] not in clubs_by_uid:
            continue
        eleven = eleven_of(r["UID"])
        if any(p is None for p in eleven):
            continue
        teams.append(club_team(clubs_by_uid[r["UID"]], eleven, bench_of(r["UID"], eleven), overrides))
        foreign.setdefault(r["Pays"], []).append(r["UID"])
        foreign_ids.append(len(teams) - 1)

    cl = champions_league(src, teams, league_rows, foreign, coef)
    # on ne garde que les clubs étrangers utiles : participants et meilleurs coefficients
    keep = set(cl) | set(foreign_ids[:OTHER_CLUBS])
    dropped = [i for i in foreign_ids if i not in keep]
    remap, kept = {}, []
    for i, t in enumerate(teams):
        if i in dropped:
            continue
        remap[i] = len(kept)
        kept.append(t)
    teams = kept
    for l in leagues:
        l["teams"] = [remap[i] for i in l["teams"]]
    cl = [remap[i] for i in cl]
    others = sorted((remap[i] for i in foreign_ids if i in keep), key=lambda i: -coef.get(teams[i]["id"], 0))
    leagues.append({"name": "Autres clubs", "country": "Europe", "kind": "clubs", "teams": others})
    for i in range(len(teams)):
        teams[i]["coef"] = round(coef.get(teams[i]["id"], 0), 2)

    # sélections nationales
    logo_files = dict(re.findall(r"\['([A-Z]{3})','([^']+)'\]", (src / "web/nation-logos.js").read_text(encoding="utf-8")))
    nations = national_teams(src, players_csv, logo_files)
    world = []
    for fed, label, quota in FEDERATIONS:
        members = [n for n in nations if n["fed"] == fed]
        world += [n["code"] for n in members[:quota]]
    euro = [n["code"] for n in nations if n["fed"] == "Europe"][:EURO_TEAMS]
    nations = [n for n in nations if n["fifaRank"] <= NATIONS_MAX_RANK or n["code"] in world or n["code"] in euro]
    start = len(teams)
    teams += nations
    index_of = {t["id"]: i for i, t in enumerate(teams)}
    for fed, label, _ in FEDERATIONS:
        ids = [i for i in range(start, len(teams)) if teams[i]["fed"] == fed]
        if ids:
            leagues.append({"name": label, "country": "Sélections", "kind": "nations", "fed": fed, "teams": ids})
    competitions = {
        "cl": {"name": "Ligue des champions", "teams": cl},
        "world": {"name": "Coupe du monde", "teams": [index_of[f"N-{c}"] for c in world]},
        "euro": {"name": "Euro", "teams": [index_of[f"N-{c}"] for c in euro]},
    }

    # écussons en grille, dans l'ordre des équipes
    rows_n = (len(teams) + LOGO_COLS - 1) // LOGO_COLS
    sheet = Image.new("RGBA", (LOGO_COLS * LOGO, rows_n * LOGO), (0, 0, 0, 0))
    for i, t in enumerate(teams):
        path = src / t.pop("logo_path")
        if not path.is_file():
            t["logo"] = False
            continue
        img = Image.open(path).convert("RGBA")
        bbox = img.getbbox()
        if bbox:
            img = img.crop(bbox)
        s = (LOGO - 4) / max(img.size)
        img = img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.LANCZOS)
        x = (i % LOGO_COLS) * LOGO + (LOGO - img.width) // 2
        y = (i // LOGO_COLS) * LOGO + (LOGO - img.height) // 2
        sheet.alpha_composite(img, (x, y))
        t["logo"] = True
    sheet.save(out / "logos.webp", quality=88, method=6)

    data = {"source": "fmastra", "logoSize": LOGO, "logoCols": LOGO_COLS, "leagues": leagues, "teams": teams,
            "competitions": competitions}
    (out / "teams.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{start} clubs, {len(teams) - start} sélections, {len(leagues)} groupes")
    for k, c in competitions.items():
        print(f"{c['name']} : " + ", ".join(teams[i]["name"] for i in c["teams"]))


if __name__ == "__main__":
    main()
