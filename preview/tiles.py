"""
Lädt swisstopo-Kacheln (Landeskarte farbig, Web-Mercator, 256 px) entlang der Fahrer-GPX
und setzt je 2×2 zu einer 512-px-Kachel zusammen. Je 16 solche Kacheln (4×4, räumlich benachbart)
kommen in ein Sammelbild (2048 px JPEG), damit die Vorschau mit wenigen Dateien auskommt.
  python3 preview/tiles.py <gpx> <zielordner>
Ergebnis: <ziel>/tiles/a<n>.jpg und tiles/index.json (Kachel → Sammelbild, Spalte, Zeile).
Quelle: © swisstopo (freie Geodaten, Quellenangabe Pflicht).
"""
import io, json, math, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

gpx, out = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
cache = os.path.join(here, "local", "cache")
pts = [(float(a), float(b)) for a, b in re.findall(r'<trkpt lat="([-\d.]+)" lon="([-\d.]+)"', open(gpx, encoding="utf8").read())]

def txy(lat, lon, z):
    n = 2 ** z
    r = math.radians(lat)
    return int((lon + 180) / 360 * n), int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)

# 512er-Zoom → Rand (in 512er-Kacheln). z12 (= Detail Zoom 13): alle Eltern der 256er-Kacheln mit Rand 1
want = set()
for z, pad in {5: 1, 6: 1, 7: 1, 8: 1, 9: 1, 10: 1, 11: 1}.items():
    for lat, lon in pts:
        x, y = txy(lat, lon, z)
        want |= {(z, x + dx, y + dy) for dx in range(-pad, pad + 1) for dy in range(-pad, pad + 1)}
for lat, lon in pts:
    x, y = txy(lat, lon, 13)
    want |= {(12, (x + dx) // 2, (y + dy) // 2) for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
print("512er-Kacheln:", len(want))

def get(z, x, y):
    p = os.path.join(cache, str(z), str(x), f"{y}.jpeg")
    if os.path.exists(p):
        return p if os.path.getsize(p) else None
    os.makedirs(os.path.dirname(p), exist_ok=True)
    url = f"https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg"
    for _ in range(3):
        r = subprocess.run(["curl", "-s", "-f", "-m", "30", "-A", "alpenstich-preview/1.0", "-o", p + ".part", "-w", "%{http_code}", url], capture_output=True, text=True)
        if r.returncode == 0:
            os.replace(p + ".part", p)
            return p
        if r.stdout in ("404", "400"):
            open(p, "wb").close()
            return None
    return None

def build(t):
    z, X, Y = t
    img = Image.new("RGB", (512, 512), (233, 236, 239))
    any_ = False
    for dx in (0, 1):
        for dy in (0, 1):
            p = get(z + 1, 2 * X + dx, 2 * Y + dy)
            if p:
                img.paste(Image.open(p).convert("RGB"), (256 * dx, 256 * dy))
                any_ = True
    return (t, img) if any_ else None

with ThreadPoolExecutor(8) as ex:
    built = [b for b in ex.map(build, sorted(want)) if b]
# Sammelbilder: pro Zoom nach 4×4-Blöcken gruppiert, damit Nachbarn im selben Bild liegen
built.sort(key=lambda b: (b[0][0], b[0][1] // 4, b[0][2] // 4, b[0][1], b[0][2]))
d = os.path.join(out, "tiles")
import shutil
shutil.rmtree(d, ignore_errors=True)
os.makedirs(d)
index, n = {}, 0
for i in range(0, len(built), 16):
    group = built[i:i + 16]
    atlas = Image.new("RGB", (2048, 2048), (233, 236, 239))
    for j, ((z, x, y), img) in enumerate(group):
        atlas.paste(img, (512 * (j % 4), 512 * (j // 4)))
        index[f"{z}/{x}/{y}"] = [n, j % 4, j // 4]
    # nur benutzte Zeilen speichern
    rows = (len(group) + 3) // 4
    atlas.crop((0, 0, 2048, 512 * rows)).save(os.path.join(d, f"a{n}.jpg"), quality=80, optimize=True)
    n += 1
json.dump({"attribution": "© swisstopo", "tileSize": 512, "minzoom": 5, "maxzoom": 12, "atlases": n, "tiles": index}, open(os.path.join(d, "index.json"), "w"))
total = sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d))
print(len(index), "Kacheln in", n, "Sammelbildern,", round(total / 1e6, 1), "MB")
