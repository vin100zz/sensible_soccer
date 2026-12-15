"""Extrait les vrais clubs et joueurs des données de fmastra pour Crampons.

Usage : python tools/build_teams.py <dossier_fmastra> <dossier_public>

Produit dans <dossier_public> :
- teams.json : championnats, clubs (noms, tenues domicile et extérieur) et onze de départ
  en 4-4-2 avec les caractéristiques utiles au jeu (notes de 1 à 20) ;
- logos.webp : les écussons, rangés en grille dans l'ordre des clubs.
"""
import csv
import json
import sys
import unicodedata
from pathlib import Path

from PIL import Image

# championnats retenus, dans l'ordre du menu : (DivisionUID, nom affiché, pays)
LEAGUES = [
    ("16", "Ligue 1", "France"),
    ("17", "Ligue 2", "France"),
    ("11", "Premier League", "Angleterre"),
    ("67", "LaLiga", "Espagne"),
    ("32", "Serie A", "Italie"),
    ("22", "Bundesliga", "Allemagne"),
    ("60", "Primeira Liga", "Portugal"),
    ("29", "Eredivisie", "Pays-Bas"),
    ("1", "Jupiler Pro League", "Belgique"),
    ("130286", "Süper Lig", "Turquie"),
]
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


def main():
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    clubs_csv = read(src / "data/clubs.csv")
    overrides = json.loads((src / "data/club_overrides.json").read_text(encoding="utf-8"))
    by_club = {}
    for p in read(src / "data/players.csv"):
        if p["IsPlayerStaff"] == "True" or p["GenderCode"] not in ("0", ""):
            continue
        by_club.setdefault(p["ClubUID"], []).append(p)

    leagues = []
    teams = []
    for div, label, country in LEAGUES:
        rows = [r for r in clubs_csv if r["DivisionUID"] == div and r["IsWomen"] == "False"]
        rows.sort(key=lambda r: -num(r["Reputation"], 0))
        ids = []
        for r in rows:
            squad = sorted(by_club.get(r["UID"], []), key=lambda p: -num(p["CurrentAbility"], 0))
            eleven = pick_eleven(squad[:30])
            if any(p is None for p in eleven):
                print(f"effectif incomplet, ignoré : {r['Name']}")
                continue
            ov = overrides.get(r["UID"], {})
            short = ov.get("name") or r["ShortName"] or r["Name"]
            home = kit(r, "Home")
            if "home_kit_id" in ov and home:
                home["pattern"] = ov["home_kit_id"]
            used_numbers = set()
            players = []
            for slot, p in zip((s for s, _ in SLOTS), eleven):
                pl = player(p, slot)
                if pl["num"] <= 0 or pl["num"] in used_numbers:
                    pl["num"] = next(n for n in range(2, 99) if n not in used_numbers)
                used_numbers.add(pl["num"])
                players.append(pl)
            teams.append({
                "id": r["UID"],
                "name": short,
                "full": r["Name"],
                "code": short_code(short),
                "city": r["City"],
                "stadium": r["Stadium"],
                "rep": num(r["Reputation"], 0),
                "home": home or {"pattern": 1, "colors": ["#8A9193"] * 3, "shorts": "#8A9193", "socks": "#8A9193"},
                "away": kit(r, "Away"),
                "players": players,
            })
            ids.append(len(teams) - 1)
        leagues.append({"name": label, "country": country, "teams": ids})

    # écussons en grille, dans l'ordre des clubs
    rows_n = (len(teams) + LOGO_COLS - 1) // LOGO_COLS
    sheet = Image.new("RGBA", (LOGO_COLS * LOGO, rows_n * LOGO), (0, 0, 0, 0))
    for i, t in enumerate(teams):
        path = src / "web/clubs" / f"TCM1_{t['id']}.png"
        if not path.exists():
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

    data = {"source": "fmastra", "logoSize": LOGO, "logoCols": LOGO_COLS, "leagues": leagues, "teams": teams}
    (out / "teams.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(teams)} clubs, {len(leagues)} championnats")


if __name__ == "__main__":
    main()
