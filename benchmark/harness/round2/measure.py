"""Objective checks of the round-2 results (models 11-20).

Usage: python -I measure.py <runs-dir> <out.json> [run names ...]
Per run and model: generic mesh check of the print plate, dimension checks on the parts
(print orientation) and function checks on the assembled parts (asm_*.stl):
interpenetration volume per pair of parts (manifold3d) and gaps at the fits.
"""
import itertools
import json
import math
import sys
from pathlib import Path

import numpy as np
import trimesh

import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("measure_r1", Path(__file__).resolve().parents[2] / "eval" / "measure.py")
m1 = importlib.util.module_from_spec(_spec)  # helpers from round 1
_spec.loader.exec_module(m1)

load, check, flag, section_xy, ray_stretches = m1.load, m1.check, m1.flag, m1.section_xy, m1.ray_stretches
fit_arc, dense_boundary, radial_profile, generic = m1.fit_arc, m1.dense_boundary, m1.radial_profile, m1.generic

MODELS = ["11-gridfinity", "12-gehaeuse", "13-schraubstock", "14-kugelgelenk", "15-malteserkreuz",
          "16-planetengetriebe", "17-schneckengetriebe", "18-rollenlager", "19-energiekette", "20-radiallufter"]
PARTS = {
    "11-gridfinity": ["bin", "baseplate"],
    "12-gehaeuse": ["case", "lid", "pin", "gland_nut"],
    "13-schraubstock": ["base", "jaw", "spindle", "handle"],
    "14-kugelgelenk": ["ball", "socket", "nut"],
    "15-malteserkreuz": ["base", "wheel", "driver"],
    "16-planetengetriebe": ["housing", "sun", "planet", "carrier"],
    "17-schneckengetriebe": ["frame", "worm", "wheel"],
    "18-rollenlager": ["bearing"],
    "19-energiekette": ["chain"],
    "20-radiallufter": ["impeller", "housing", "cover"],
}
# Spalt-Erwartung zwischen montierten Teilen: (teil a, teil b, min, max) in mm
GAPS = {
    "11-gridfinity": [("bin", "baseplate", 0.0, 0.5)],
    "12-gehaeuse": [("lid", "case", 0.0, 0.5), ("pin", "case", 0.05, 0.6), ("pin", "lid", 0.05, 0.6),
                    ("gland_nut", "case", 0.0, 0.6)],
    "13-schraubstock": [("jaw", "base", 0.0, 0.5), ("spindle", "base", 0.05, 0.6), ("handle", "spindle", 0.0, 0.4)],
    "14-kugelgelenk": [("ball", "socket", 0.05, 0.4), ("nut", "socket", 0.05, 0.6)],
    "15-malteserkreuz": [("wheel", "base", 0.0, 0.5), ("driver", "base", 0.0, 0.5), ("driver", "wheel", 0.05, 1.5)],
    "16-planetengetriebe": [("planet", "sun", 0.02, 0.6), ("planet", "housing", 0.0, 0.6), ("carrier", "planet", 0.05, 0.6),
                            ("sun", "housing", 0.0, 0.6)],
    "17-schneckengetriebe": [("worm", "wheel", 0.02, 0.7), ("wheel", "frame", 0.0, 0.5), ("worm", "frame", 0.0, 0.6)],
    "20-radiallufter": [("impeller", "housing", 0.9, 5.0), ("cover", "housing", 0.0, 0.5), ("impeller", "cover", 0.5, 5.0)],
}
PIP = {"18-rollenlager": 12, "19-energiekette": 6}  # minimum number of separate bodies


# ---------------------------------------------------------------- helpers
def files_of(d):
    return {p.stem.lower(): p for p in sorted(d.glob("*.stl"))}


def part(files, name):
    return files.get(name) or next((v for k, v in files.items() if not k.startswith("asm_") and k.startswith(name)), None)


def asm_parts(files, name):
    """All assembled copies of a part: asm_<name>.stl or asm_<name>_1.stl ..."""
    out = [v for k, v in files.items() if k == f"asm_{name}" or (k.startswith(f"asm_{name}_") and k[len(name) + 5:].isdigit())]
    return out


def to_manifold(m):
    import manifold3d as mf
    mesh = mf.Mesh(vert_properties=np.asarray(m.vertices, np.float32), tri_verts=np.asarray(m.faces, np.uint32))
    man = mf.Manifold(mesh)
    if man.status() != mf.Error.NoError:
        return None
    return man


def inter_volume(a, b):
    """Interpenetration volume in mm³; None if a mesh is not manifold."""
    if not (a.bounds[0] <= b.bounds[1]).all() or not (b.bounds[0] <= a.bounds[1]).all():
        return 0.0
    ma, mb = to_manifold(a), to_manifold(b)
    if ma is None or mb is None:
        return None
    return float((ma ^ mb).volume())


def gap(a, b, n=20000, search=6.0):
    """Smallest distance between the surfaces. manifold3d.min_gap (exact, up to `search` mm);
    falls back to sampling if a mesh is not manifold."""
    ma, mb = to_manifold(a), to_manifold(b)
    if ma is not None and mb is not None:
        g = float(ma.min_gap(mb, search))
        return g if g < search else float("inf")
    d1 = m1.min_gap(a, b, n)
    d2 = m1.min_gap(b, a, n)
    return min(d1, d2)


def min_caliper(poly):
    """Smallest width of a polygon (across flats for a hexagon)."""
    hull = np.array(poly.convex_hull.exterior.coords)
    best = 1e9
    for i in range(len(hull) - 1):
        e = hull[i + 1] - hull[i]
        L = np.linalg.norm(e)
        if L < 1e-9:
            continue
        nrm = np.array([-e[1], e[0]]) / L
        w = (hull @ nrm).max() - (hull @ nrm).min()
        best = min(best, w)
    return best


def circles(polys, rmin, rmax, holes=True):
    """Round holes (holes=True) or solid circles (False) with radius in range: [(r, (x, y))]."""
    from shapely.geometry import Polygon
    out = []
    rings = []
    for p in polys:
        rings += [Polygon(r) for r in p.interiors] if holes else [Polygon(p.exterior)]
    for q in rings:
        r_eq = math.sqrt(q.area / math.pi)
        if rmin <= r_eq <= rmax and q.length / (2 * math.pi * r_eq) < 1.08:
            out.append((r_eq, (q.centroid.x, q.centroid.y)))
    return out


def tooth_count(polys, ctr, outer=True):
    r = radial_profile(polys, ctr, outer=outer, n=1440)
    if r is None:
        return None, None
    r = r[~np.isnan(r)]
    mid = (np.nanmax(r) + np.nanmin(r)) / 2
    s = np.sign(r - mid)
    n = int(np.sum((s[:-1] < 0) & (s[1:] >= 0)) + ((s[-1] < 0) & (s[0] >= 0)))
    return n, (float(np.nanmin(r)), float(np.nanmax(r)))


def mid_section(m, frac=0.5):
    z = m.bounds[0, 2] + frac * m.extents[2]
    return section_xy(m, z), z


def axis_center(m):
    return (m.bounds[0][:2] + m.bounds[1][:2]) / 2


def largest(polys):
    return max(polys, key=lambda p: p.area) if polys else None


# ---------------------------------------------------------------- model checks (parts in print orientation)
def m11(f):
    c = []
    b, bp = load(part(f, "bin")), load(part(f, "baseplate"))
    e = sorted(b.extents[:2])
    c.append(check("bin footprint", e[1], 83.2, 83.8))
    c.append(check("bin height with lip", b.extents[2], 45.9, 46.9))
    feet = [p for p in section_xy(b, b.bounds[0, 2] + 1.0) if p.area > 300]
    c.append(check("number of feet", len(feet), 4, 4, ""))
    if feet:
        c.append(check("foot width at z=1", np.mean([min_caliper(p) for p in feet]), 36.7, 37.7))
    e = sorted(bp.extents[:2])
    c.append(check("baseplate footprint", e[1], 83.7, 84.3))
    c.append(check("baseplate height", bp.extents[2], 6.95, 7.55))
    holes = []
    for z in (1.0, 1.6, 2.2):
        holes = max(holes, circles(section_xy(bp, bp.bounds[0, 2] + z), 3.0, 3.5), key=len)
    c.append(check("magnet holes Ø6.5", len(holes), 16, 16, ""))
    return c


def m12(f):
    c = []
    case, lid, pin, nut = (load(part(f, n)) for n in ("case", "lid", "pin", "gland_nut"))
    ac = asm_parts(f, "case")
    cref = load(ac[0]) if ac else case  # dimensions in the assembled pose (print orientation is free)
    sec = section_xy(cref, cref.bounds[0, 2] + 5)
    bb = largest(sec)
    if bb is not None:
        x0, y0, x1, y1 = bb.bounds
        c.append(check("base length at z=5", x1 - x0 if x1 - x0 > y1 - y0 else y1 - y0, 99.6, 100.4))
        c.append(check("base width at z=5", min(x1 - x0, y1 - y0), 69.6, 70.4))
        inner = [p for p in bb.interiors]
        if inner:
            from shapely.geometry import Polygon
            ib = Polygon(inner[0]).bounds
            c.append(check("wall thickness", ((x1 - x0) - (ib[2] - ib[0])) / 2, 2.3, 2.7))
    c.append(check("lid footprint long side", max(lid.extents[:2]), 99.6, 100.6))
    ext = sorted(pin.extents)
    c.append(check("pin Ø", ext[1], 2.8, 3.1))  # middle extent: a flat for printing does not count
    ns = largest(section_xy(nut, nut.bounds[0, 2] + nut.extents[2] * 0.5))
    if ns is not None:
        c.append(check("nut across flats", min_caliper(ns), 26.7, 27.3))
        th = circles([ns], 9.0, 10.6)
        c.append(flag("nut internal thread/bore ~M20", bool(th) or bool(ns.interiors), f"{len(ns.interiors)} Bohrungen"))
    return c


def m13(f):
    c = []
    base, jaw, sp, hd = (load(part(f, n)) for n in ("base", "jaw", "spindle", "handle"))
    e = sorted(base.extents)
    c.append(check("base length", e[2], 89.6, 90.6))
    c.append(check("base width", e[1], 39.6, 40.4))
    c.append(check("spindle length", max(sp.extents), 64.5, 67.5))
    # thread: section points across the spindle axis (printed standing), radius around the axis
    ax = int(np.argmax(sp.extents))
    ctr = (sp.bounds[0] + sp.bounds[1]) / 2
    rmax, rmin = [], []
    for t in np.linspace(0.3, 0.7, 9):
        o = ctr.copy()
        o[ax] = sp.bounds[0, ax] + t * sp.extents[ax]
        nrm = np.zeros(3)
        nrm[ax] = 1
        s = sp.section(plane_origin=o, plane_normal=nrm)
        if s is None:
            continue
        r = np.linalg.norm(np.delete(s.vertices - ctr, ax, axis=1), axis=1)
        rmax.append(r.max())
        rmin.append(r.min())
    if rmax:
        c.append(check("spindle outer Ø", 2 * float(np.median(rmax)), 11.5, 12.2))
        c.append(check("thread depth", float(np.median(rmax) - np.median(rmin)), 1.2, 2.0))
    hs = largest(section_xy(hd, hd.bounds[1, 2] - 3)) or largest(section_xy(hd, hd.bounds[0, 2] + 3))
    c.append(check("handle Ø", max(hd.extents[:2]), 29.0, 31.0))
    if hs is not None and hs.interiors:
        from shapely.geometry import Polygon
        c.append(check("hex pocket across flats", min_caliper(Polygon(hs.interiors[0])), 8.1, 8.6))
    return c


def m14(f):
    c = []
    ball, sock, nut = (load(part(f, n)) for n in ("ball", "socket", "nut"))
    pts = ball.vertices
    # ball: fitted sphere through the vertices farthest from the stem
    z_axis = np.argmax(ball.extents)
    top = pts[pts[:, z_axis] > ball.bounds[1, z_axis] - 18]
    if len(top) > 20:
        A = np.c_[2 * top, np.ones(len(top))]
        sol, *_ = np.linalg.lstsq(A, (top ** 2).sum(1), rcond=None)
        r = math.sqrt(sol[3] + (sol[:3] ** 2).sum())
        c.append(check("ball Ø", 2 * r, 19.7, 20.3))
    c.append(check("ball length (ball centre to stem end 35 + radius 10)", max(ball.extents), 44.5, 45.5))
    c.append(check("socket base Ø", max(sock.extents[:2]), 44.6, 45.4))
    holes = circles(section_xy(sock, sock.bounds[0, 2] + 2.5), 2.0, 2.5)
    c.append(check("socket mounting holes", len(holes), 3, 3, ""))
    fingers = [p for p in section_xy(sock, sock.bounds[1, 2] - 3) if p.area > 5]
    c.append(check("socket fingers", len(fingers), 4, 4, ""))
    ns = largest(section_xy(nut, nut.bounds[0, 2] + nut.extents[2] * 0.4))
    if ns is not None:
        c.append(check("nut across flats", min_caliper(ns), 35.6, 36.4))
    return c


def m15(f):
    c = []
    base, wheel, drv = (load(part(f, n)) for n in ("base", "wheel", "driver"))
    e = sorted(base.extents)
    c.append(check("base plate length", e[2], 99.6, 100.4))
    axes = circles(section_xy(base, base.bounds[1, 2] - 3), 3.8, 4.2, holes=False)
    if len(axes) >= 2:
        (r1, p1), (r2, p2) = sorted(axes)[:2]
        c.append(check("centre distance", np.linalg.norm(np.subtract(p1, p2)), 39.8, 40.2))
    else:
        c.append(check("centre distance", None, 39.8, 40.2))
    ws, _ = mid_section(wheel)
    W = largest(ws)
    if W is not None:
        bores = circles([W], 4.0, 4.4)
        ctr = bores[0][1] if bores else axis_center(wheel)
        r = radial_profile([W], np.array(ctr), n=1440)
        deep = r < np.nanmin(r) + 3  # only the slots, not the locking arcs
        slots = int(np.sum(deep[1:] & ~deep[:-1]) + (deep[0] & ~deep[-1]))
        c.append(check("slots", slots, 4, 4, ""))
        c.append(check("wheel radius", np.nanmax(r), 27.8, 30.5))
        c.append(flag("bore Ø8.4", bool(bores)))
    # crank radius: bore to pin in the driver
    best = None
    for frac in np.linspace(0.1, 0.9, 9):
        s, _ = mid_section(drv, frac)
        bores = circles(s, 4.0, 4.4)
        pins = circles(s, 2.8, 3.2, holes=False)
        if bores and pins:
            best = np.linalg.norm(np.subtract(bores[0][1], pins[0][1]))
            break
    if best is None:  # pin and bore in different planes: axis from the bounding box of the bore plane
        for frac in np.linspace(0.1, 0.9, 9):
            s, _ = mid_section(drv, frac)
            pins = circles(s, 2.8, 3.2, holes=False)
            if pins:
                for frac2 in np.linspace(0.1, 0.9, 9):
                    b = circles(mid_section(drv, frac2)[0], 4.0, 4.4)
                    if b:
                        best = np.linalg.norm(np.subtract(b[0][1], pins[0][1]))
                        break
                break
    c.append(check("crank radius", best, 28.0, 28.6))
    return c


def gear_teeth(m, outer=True, frac=0.5):
    s, _ = mid_section(m, frac)
    P = largest(s)
    if P is None:
        return None, None, None
    bores = circles([P], 2.0, 4.5)
    ctr = np.array(bores[0][1]) if bores else np.array(P.centroid.coords[0])
    if outer:
        n, rr = tooth_count([P], ctr, True)
    else:
        from shapely.geometry import Polygon
        inner = [Polygon(r) for r in P.interiors]
        n, rr = tooth_count([largest(inner)], ctr, True) if inner else (None, None)
    return n, rr, bores


def m16(f):
    c = []
    hs, sun, pl, car = (load(part(f, n)) for n in ("housing", "sun", "planet", "carrier"))
    best = (None, None)
    for frac in (0.3, 0.5, 0.7, 0.85):
        n, rr, _ = gear_teeth(sun, True, frac)
        if n and abs(n - 12) < abs((best[0] or 99) - 12):
            best = (n, rr)
    c.append(check("sun teeth", best[0], 12, 12, ""))
    if best[1]:
        c.append(check("sun tip Ø", 2 * best[1][1], 13.5, 14.2))
    n, rr, bores = gear_teeth(pl)
    c.append(check("planet teeth", n, 18, 18, ""))
    if rr:
        c.append(check("planet tip Ø", 2 * rr[1], 19.5, 20.2))
    c.append(check("planet bore", 2 * bores[0][0] if bores else None, 5.2, 5.6))
    best = None
    for frac in (0.4, 0.55, 0.7, 0.85):
        n, rr, _ = gear_teeth(hs, False, frac)
        if n and (best is None or abs(n - 48) < abs(best - 48)):
            best = n
    c.append(check("ring gear teeth", best, 48, 48, ""))
    c.append(check("housing outer Ø", max(hs.extents[:2]), 61.6, 62.4))
    pins = []
    ac = asm_parts(f, "carrier")
    cref = load(ac[0]) if ac else car  # measure the pins in the assembled pose (print orientation is free)
    for frac in np.linspace(0.05, 0.95, 10):
        p = circles(mid_section(cref, frac)[0], 2.3, 2.7, holes=False)
        if len(p) >= 3:
            pins = p
            break
    if len(pins) >= 3:
        ctr = np.mean([q[1] for q in pins[:3]], axis=0)
        c.append(check("carrier pin circle radius", np.mean([np.linalg.norm(np.subtract(q[1], ctr)) for q in pins[:3]]), 14.85, 15.15))
    else:
        c.append(check("carrier pin circle radius", None, 14.85, 15.15))
    return c


def m17(f):
    c = []
    fr, worm, wh = (load(part(f, n)) for n in ("frame", "worm", "wheel"))
    n, rr, bores = gear_teeth(wh)
    c.append(check("wheel teeth", n, 30, 30, ""))
    if rr:
        c.append(check("wheel tip Ø", 2 * rr[1], 47.3, 48.4))
    c.append(check("wheel bore", 2 * bores[0][0] if bores else None, 6.1, 6.5))
    ax = int(np.argmax(worm.extents))
    c.append(check("worm length with shafts", worm.extents[ax], 58.0, 62.0))
    ctr = (worm.bounds[0] + worm.bounds[1]) / 2
    other = [i for i in range(3) if i != ax]
    o = ctr.copy()
    o[other[0]] += 9.6  # between root (7.1) and tip circle (10.5)
    o[ax] = worm.bounds[0][ax] - 1
    d = np.zeros(3)
    d[ax] = 1
    st = ray_stretches(worm, o, d)
    starts = [s for s, e in st if e - s < 4.5]
    pitch = np.median(np.diff(starts)) if len(starts) >= 3 else None
    c.append(check("worm lead", pitch, 4.55, 4.87))
    c.append(check("frame base long side", max(fr.extents[:2]), 79.6, 80.6))
    return c


def bodies_gap(m, n=8000):
    man = to_manifold(m)
    if man is not None:  # split with manifold3d: robust against edges where faces of one body touch
        parts = [q for q in man.decompose() if q.volume() > 1]
        bodies = []
        for q in parts:
            qm = q.to_mesh()
            bodies.append(trimesh.Trimesh(np.asarray(qm.vert_properties)[:, :3], np.asarray(qm.tri_verts), process=False))
        gaps = []
        for (a, qa), (b, qb) in itertools.combinations(zip(bodies, parts), 2):
            if np.linalg.norm(a.centroid - b.centroid) > (max(a.extents) + max(b.extents)) / 2 + 2:
                continue
            g = float(qa.min_gap(qb, 6.0))
            gaps.append(g if g < 6.0 else float("inf"))
        return bodies, (min(gaps) if gaps else None)
    bodies = [b for b in m.split(only_watertight=False) if b.volume > 1]
    gaps = []
    for a, b in itertools.combinations(bodies, 2):
        if np.linalg.norm(a.centroid - b.centroid) > (max(a.extents) + max(b.extents)) / 2 + 2:
            continue
        gaps.append(gap(a, b, n))
    return bodies, (min(gaps) if gaps else None)


def m18(f):
    c = []
    br = load(part(f, "bearing"))
    c.append(check("outer Ø", max(br.extents[:2]), 59.6, 60.4))
    c.append(check("width", br.extents[2], 14.6, 15.4))
    s, _ = mid_section(br)
    holes = circles(s, 9.7, 10.3)
    c.append(check("bore", 2 * holes[0][0] if holes else None, 19.6, 20.4))
    bodies, g = bodies_gap(br, 4000)
    c.append(check("separate bodies", len(bodies), 12, 200, ""))
    c.append(check("smallest gap between bodies", g, 0.35, 2.0))
    return c


def m19(f):
    c = []
    ch = load(part(f, "chain"))
    bodies, g = bodies_gap(ch, 4000)
    c.append(check("separate links", len(bodies), 6, 6, ""))
    ax = int(np.argmax(ch.extents))
    if len(bodies) >= 3:
        xs = sorted(b.centroid[ax] for b in bodies)
        c.append(check("pitch", float(np.median(np.diff(xs))), 19.7, 20.3))
    c.append(check("smallest gap between links", g, 0.35, 2.0))
    # inner width: ray across the middle of the middle link
    if bodies:
        b = sorted(bodies, key=lambda b: b.centroid[ax])[len(bodies) // 2]
        cr = [i for i in range(3) if i != ax and i != 2][0]
        o = b.centroid.copy()
        o[cr] = ch.bounds[0][cr] - 5
        o[2] = ch.bounds[0][2] + ch.extents[2] / 2
        d = np.zeros(3)
        d[cr] = 1
        st = ray_stretches(ch, o, d)
        airs = [st[i + 1][0] - st[i][1] for i in range(len(st) - 1)]
        c.append(check("inner width", max(airs) if airs else None, 14.6, 15.4))
    return c


def m20(f):
    c = []
    imp, hs, cov = (load(part(f, n)) for n in ("impeller", "housing", "cover"))
    c.append(check("impeller Ø", max(imp.extents[:2]), 59.5, 60.5))
    zb = imp.bounds[0, 2] + 2 + 5 if imp.extents[2] < 14 else imp.bounds[1, 2] - 7
    blades = [p for p in section_xy(imp, zb) if 3 < p.area < 60]
    c.append(check("blades", len(blades), 12, 12, ""))
    s = section_xy(hs, hs.bounds[0, 2] + 1.0)
    bore = circles(s, 3.8, 4.2)
    if bore:
        ctr = np.array(bore[0][1])
        z = hs.bounds[0, 2] + 2 + 7
        r = []
        angs = np.arange(0, 360, 1)
        for a in np.radians(angs):
            st = ray_stretches(hs, [ctr[0], ctr[1], z], [math.cos(a), math.sin(a), 0])
            r.append(st[0][0] if st else np.inf)
        r = np.array(r)
        # The outlet may cut into the start of the spiral (a 33->45 spiral leaves only 12 at the end; the outlet is 20 wide).
        c.append(check("spiral smallest radius", float(r.min()), 32.3, 35.0))
        sp = np.isfinite(r) & (r <= 46.5)
        c.append(check("spiral largest radius (without outlet)", float(r[sp].max()) if sp.any() else None, 43.0, 46.5))
        # growth over 360°: slope of the wall over the angle, counted from the smallest radius
        i0 = int(np.argmin(r))
        rel = (angs - angs[i0]) % 360
        slope = np.polyfit(rel[sp], r[sp], 1)[0] if sp.sum() > 30 else None
        c.append(check("spiral growth over 360°", abs(slope) * 360 if slope is not None else None, 10.0, 14.0))
    else:
        c.append(check("bottom bore Ø8", None, 7.6, 8.4))
    cs = largest(section_xy(cov, cov.bounds[0, 2] + cov.extents[2] / 2))
    inl = circles([cs], 17.0, 18.0) if cs is not None else []
    c.append(check("inlet Ø", 2 * inl[0][0] if inl else None, 34.5, 35.5))
    return c


CHECKS = {"11-gridfinity": m11, "12-gehaeuse": m12, "13-schraubstock": m13, "14-kugelgelenk": m14,
          "15-malteserkreuz": m15, "16-planetengetriebe": m16, "17-schneckengetriebe": m17,
          "18-rollenlager": m18, "19-energiekette": m19, "20-radiallufter": m20}


# ---------------------------------------------------------------- function in the assembly
def function(model, files):
    need = PARTS[model]
    asm = {n: [load(p) for p in asm_parts(files, n)] for n in need}
    present = [n for n in need if asm[n]]
    out = {"asm_present": f"{len(present)}/{len(need)}", "asm_ratio": len(present) / len(need)}
    if model in PIP:
        out["pairs"] = []
        out["interference_mm3"] = 0.0
        return out
    flat = [(n, i, m) for n in present for i, m in enumerate(asm[n])]
    inter, unknown = 0.0, 0
    pairs = []
    for (na, ia, a), (nb, ib, b) in itertools.combinations(flat, 2):
        v = inter_volume(a, b)
        if v is None:
            unknown += 1
        else:
            inter += v
        pairs.append({"a": f"{na}{ia}", "b": f"{nb}{ib}", "inter_mm3": None if v is None else round(v, 3)})
    out["interference_mm3"] = round(inter, 3)
    out["interference_unknown_pairs"] = unknown
    gaps = []
    for a, b, lo, hi in GAPS.get(model, []):
        if not (asm.get(a) and asm.get(b)):
            gaps.append({"pair": f"{a}-{b}", "gap": None, "expected": f"{lo}..{hi}", "pass": False})
            continue
        g = min(gap(x, y, 15000) for x in asm[a] for y in asm[b])
        gaps.append({"pair": f"{a}-{b}", "gap": round(g, 3), "expected": f"{lo}..{hi}", "pass": lo <= g + 1e-3 and g <= hi})
    out["gaps"] = gaps
    out["pairs"] = pairs
    return out


def main():
    runs, out = Path(sys.argv[1]), Path(sys.argv[2])
    only = sys.argv[3:] or None
    res = json.loads(out.read_text()) if out.exists() else {}
    for rdir in sorted(p for p in runs.iterdir() if p.is_dir()):
        if only and rdir.name not in only:
            continue
        res[rdir.name] = {}
        for model in MODELS:
            d = rdir / model
            files = files_of(d) if d.exists() else {}
            entry = {"files": sorted(files)}
            if "plate" not in files:
                entry["status"] = "missing"
                res[rdir.name][model] = entry
                continue
            try:
                entry["generic"] = generic(files["plate"])
                g = entry["generic"]
                if not g.get("watertight"):  # closed, but with edges where faces touch
                    mm = to_manifold(load(files["plate"]))
                    if mm is not None:
                        g.update(watertight=True, watertight_via="manifold3d", volume_mm3=round(float(mm.volume()), 1))
            except Exception as e:
                entry["generic_error"] = repr(e)
            try:
                entry["checks"] = CHECKS[model](files)
                p = [c["pass"] for c in entry["checks"]]
                entry["dim_ratio"] = round(sum(p) / len(p), 3)
            except Exception as e:
                entry["checks_error"] = repr(e)
                entry["dim_ratio"] = 0.0
            try:
                entry["function"] = function(model, files)
            except Exception as e:
                entry["function_error"] = repr(e)
            entry["status"] = "measured"
            res[rdir.name][model] = entry
            print(rdir.name, model, entry.get("dim_ratio"), entry.get("function", {}).get("interference_mm3"),
                  entry.get("checks_error", ""), entry.get("function_error", ""), flush=True)
    out.write_text(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
