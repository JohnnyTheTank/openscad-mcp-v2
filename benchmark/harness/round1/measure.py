"""Objective geometry checks for round 1 of the MCP benchmark (models 01-10).

Usage: python -I measure.py <runs-dir> <out.json>
Reads runs/<server>/<model>/*.stl and checks against the target dimensions of the round-1 spec.
Every check is pass/fail with its measured value; dimension points (30) = share of checks passed.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import trimesh

MODELS = [
    "01-kalibrierwuerfel", "02-kabelhalter", "03-handystaender", "04-stapelbox",
    "05-besenhalter", "06-schraubdose", "07-getriebe", "08-scharnier",
    "09-twist-vase", "10-platinengehaeuse",
]
BUILD = 256.0


# ---------------------------------------------------------------- helpers
def load(p):
    m = trimesh.load(p, force="mesh")
    m.merge_vertices()
    return m


def check(name, value, lo, hi, unit="mm"):
    ok = value is not None and lo <= value <= hi
    return {"check": name, "value": None if value is None else round(float(value), 3),
            "expected": f"{lo}..{hi} {unit}".strip(), "pass": bool(ok)}


def flag(name, ok, info=""):
    return {"check": name, "value": info, "expected": "ja", "pass": bool(ok)}


def section_xy(m, z):
    """Section at height z, coordinates in world XY."""
    s = m.section(plane_origin=[0, 0, z], plane_normal=[0, 0, 1])
    if s is None:
        return []
    planar, _ = s.to_planar(to_2D=_xy_frame(z), check=False)
    return list(planar.polygons_full)


def _xy_frame(z):
    # to_2D expects the transform world -> plane
    T = np.eye(4)
    T[2, 3] = -z
    return T


def ray_stretches(m, origin, direction):
    """Material intervals along a ray: list of (start, end) as distance from the origin."""
    origin = np.asarray(origin, float)
    d = np.asarray(direction, float)
    d = d / np.linalg.norm(d)
    locs, _, _ = m.ray.intersects_location([origin], [d], multiple_hits=True)
    if len(locs) == 0:
        return []
    t = np.sort(np.unique(np.round((locs - origin) @ d, 4)))
    return [(t[i], t[i + 1]) for i in range(0, len(t) - 1, 2)]


def eq_diam(poly):
    return 2 * math.sqrt(poly.area / math.pi)


def interiors(polys):
    from shapely.geometry import Polygon
    out = []
    for p in polys:
        for r in p.interiors:
            out.append(Polygon(r))
    return out


def fit_arc(points, rmin, rmax, tol=0.2, iters=4000, rng=np.random.default_rng(1)):
    """RANSAC circle with radius in [rmin, rmax]: (r, centre, angular coverage of the inliers in degrees)."""
    pts = np.asarray(points)
    if len(pts) < 10:
        return None
    best = None
    for _ in range(iters):
        a, b, c = pts[rng.choice(len(pts), 3, replace=False)]
        d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
        if abs(d) < 1e-9:
            continue
        ux = ((a @ a) * (b[1] - c[1]) + (b @ b) * (c[1] - a[1]) + (c @ c) * (a[1] - b[1])) / d
        uy = ((a @ a) * (c[0] - b[0]) + (b @ b) * (a[0] - c[0]) + (c @ c) * (b[0] - a[0])) / d
        ctr = np.array([ux, uy])
        r = np.linalg.norm(a - ctr)
        if not rmin <= r <= rmax:
            continue
        inl = np.abs(np.linalg.norm(pts - ctr, axis=1) - r) < tol
        if best is None or inl.sum() > best[0]:
            best = (inl.sum(), r, ctr, inl)
    if best is None:
        return None
    _, r, ctr, inl = best
    ang = np.sort(np.degrees(np.arctan2(*(pts[inl] - ctr).T[::-1])) % 360)
    gaps = np.diff(np.concatenate([ang, [ang[0] + 360]]))
    coverage = 360 - gaps.max()
    r = np.mean(np.linalg.norm(pts[inl] - ctr, axis=1))
    return r, ctr, coverage, int(inl.sum())


def dense_boundary(polys, step=0.1):
    pts = []
    for p in polys:
        for ring in [p.exterior, *p.interiors]:
            n = max(int(ring.length / step), 8)
            pts += [ring.interpolate(i / n, normalized=True).coords[0] for i in range(n)]
    return np.array(pts)


def radial_profile(polys, ctr, outer=True, n=720):
    """Radius of the outer (or inner) contour over the angle."""
    from shapely.geometry import LineString, Point
    ctr = np.asarray(ctr)
    rings = []
    for p in polys:
        rings += [p.exterior] if outer else list(p.interiors)
    if not rings:
        return None
    radii = []
    for k in range(n):
        a = 2 * math.pi * k / n
        ray = LineString([tuple(ctr), tuple(ctr + 500 * np.array([math.cos(a), math.sin(a)]))])
        ds = []
        for r in rings:
            x = ray.intersection(r)
            if x.is_empty:
                continue
            geoms = getattr(x, "geoms", [x])
            ds += [Point(ctr).distance(g) for g in geoms]
        radii.append(max(ds) if (ds and outer) else (min(ds) if ds else np.nan))
    return np.array(radii)


def count_peaks(r):
    r = np.asarray(r)
    r = r - np.nanmean(r)
    s = np.sign(r)
    return int(np.sum((s[:-1] < 0) & (s[1:] >= 0)) + ((s[-1] < 0) & (s[0] >= 0)))


def min_gap(a, b, n=40000):
    pts = a.sample(n)
    _, d, _ = trimesh.proximity.closest_point(b, pts)
    return float(d.min())


def overhang_area(m, angle=45.0):
    """Area of downward faces steeper than `angle` from vertical, excluding faces on the bed (centre > z_min + 0.2 mm)."""
    n = m.face_normals
    lim = -math.sin(math.radians(90 - angle))  # nz < -cos(45°)
    ctr_z = m.triangles_center[:, 2]
    mask = (n[:, 2] < lim) & (ctr_z > m.bounds[0, 2] + 0.2)
    return float(m.area_faces[mask].sum())


def part_files(d):
    return {p.stem: p for p in sorted(d.glob("*.stl"))}


def pick(files, *names):
    for n in names:
        for k, v in files.items():
            if k.lower() == n:
                return v
    for n in names:
        for k, v in files.items():
            if n in k.lower():
                return v
    return None


# ---------------------------------------------------------------- per model checks
def m01(f):
    m = load(f["plate"])
    lo, hi = m.bounds
    c = (lo + hi) / 2
    size = hi - lo
    out = [check(f"edge {a}", size[i], 19.8, 20.2) for i, a in enumerate("XYZ")]
    # chamfer: 0.2 mm from the top edge the surface lies at 20 - 0.8
    s = ray_stretches(m, [hi[0] - 0.2, c[1] + 3, hi[2] + 5], [0, 0, -1])
    top = hi[2] + 5 - s[0][0] if s else None
    out.append(check("chamfer: height 0.2 mm from the edge", None if top is None else top - lo[2], 18.9, 19.5))

    def engraved(origin_fn, d):
        depths = []
        for u in np.linspace(-4.5, 4.5, 19):
            for v in np.linspace(-4.5, 4.5, 19):
                o = origin_fn(u, v)
                st = ray_stretches(m, o, d)
                if st:
                    depths.append(st[0][0] - 5)
        depths = np.array(depths)
        hits = depths[(depths > 0.3) & (depths < 1.0)]
        return len(hits), (float(np.median(hits)) if len(hits) else None)

    for label, o, d in [
        ("X vorn (-Y)", lambda u, v: [c[0] + u, lo[1] - 5, c[2] + v], [0, 1, 0]),
        ("Y rechts (+X)", lambda u, v: [hi[0] + 5, c[1] + u, c[2] + v], [-1, 0, 0]),
        ("Z oben", lambda u, v: [c[0] + u, c[1] + v, hi[2] + 5], [0, 0, -1]),
    ]:
        n, depth = engraved(o, d)
        out.append(flag(f"engraving {label} present", n >= 8, f"{n} Treffer"))
        out.append(check(f"engraving depth {label}", depth, 0.45, 0.8))
    return out


def m02(f):
    m = load(f["plate"])
    lo, hi = m.bounds
    size = hi - lo
    out = [check("plate length", size[0] if size[0] > size[1] else size[1], 59.5, 60.5),
           check("plate width", min(size[0], size[1]), 14.5, 15.5 + 0.01)]
    holes_bot = [h for h in interiors(section_xy(m, lo[2] + 0.4)) if 2.5 < eq_diam(h) < 6]
    out.append(check("screw holes (count)", len(holes_bot), 2, 2, "pcs"))
    if holes_bot:
        out.append(check("passage Ø", np.mean([eq_diam(h) for h in holes_bot]), 3.5, 4.2))
    top_holes = [h for h in interiors(section_xy(m, lo[2] + 2.85)) if 4 < eq_diam(h) < 9]
    out.append(check("countersink Ø at the plate top", np.mean([eq_diam(h) for h in top_holes]) if top_holes else None, 6.0, 7.6))
    # clips: cross direction (cable across the plate) -> section along the long axis
    long_ax = 0 if size[0] > size[1] else 1
    arcs = clip_arcs(m, long_ax)
    out.append(check("clips found (Ø6 arcs)", len(arcs), 3, 3, "pcs"))
    if arcs:
        out.append(check("clip inner Ø", 2 * np.mean([a[0] for a in arcs]), 5.7, 6.4))
        opening = [2 * a[0] * math.sin(math.radians((360 - a[2]) / 2)) for a in arcs]
        out.append(check("clip opening", float(np.mean(opening)), 4.5, 5.5))
        if len(arcs) >= 2:
            xs = sorted(a[1][0] for a in arcs)
            out.append(check("clip spacing", float(np.mean(np.diff(xs))), 14.5, 15.5))
    return out


def dense_from_path(s, drop_axis):
    keep = [i for i in range(3) if i != drop_axis]
    pts = []
    for e in s.discrete:
        seg = e[:, keep]
        for a, b in zip(seg[:-1], seg[1:]):
            n = max(int(np.linalg.norm(b - a) / 0.1), 1)
            pts += list(a + (b - a) * np.linspace(0, 1, n, endpoint=False)[:, None])
    return np.array(pts)


def clip_arcs(m, long_ax):
    """Looks for Ø6 arcs in sections across the long axis (cable parallel to the short axis)
    and alternatively in sections along the long axis."""
    lo, hi = m.bounds
    short_ax = 1 - long_ax
    mid = (lo[short_ax] + hi[short_ax]) / 2
    o = [0, 0, 0]; o[short_ax] = mid
    n = [0, 0, 0]; n[short_ax] = 1
    s = m.section(plane_origin=o, plane_normal=n)
    found = []
    if s is not None:
        pts = dense_from_path(s, short_ax)  # Koordinaten (long, z) bzw. sortiert
        rest = pts.copy()
        for _ in range(5):
            arc = fit_arc(rest, 2.6, 3.5, tol=0.15)
            if not arc or arc[2] < 150:
                break
            found.append(arc)
            rest = rest[np.linalg.norm(rest - arc[1], axis=1) > arc[0] + 2]
    if found:  # drop secondary arcs (e.g. countersinks) with far fewer hits
        top = max(a[3] for a in found)
        found = [a for a in found if a[3] >= 0.75 * top]
    return found


def m03(f):
    m = load(f["plate"])
    dims = np.sort(m.extents)
    return [
        check("width 70 (one edge)", min(dims, key=lambda d: abs(d - 70)), 69.0, 71.0),
        check("stand depth (longest edge)", dims[-1], 90.0, 200.0),
        flag("one connected body", len(m.split(only_watertight=False)) == 1),
    ]


def m04(f):
    out = []
    box, lid = pick(f, "box"), pick(f, "lid")
    out.append(flag("parts box+lid present", box is not None and lid is not None))
    if box is None:
        return out
    b = load(box)
    lo, hi = b.bounds
    sx, sy = sorted(b.extents[:2])[::-1]
    out += [check("box outside L", sx, 79.6, 80.4), check("box outside W", sy, 59.6, 60.4),
            check("box height (40, or 42 with foot)", b.extents[2], 39.6, 42.4)]
    c = (lo + hi) / 2
    st = ray_stretches(b, [lo[0] - 5, c[1], lo[2] + 25], [1, 0, 0])
    out.append(check("wall thickness", st[0][1] - st[0][0] if st else None, 1.4, 1.8))
    foot = section_xy(b, lo[2] + 1.0)
    if foot:
        fb = np.array(foot[0].bounds) if len(foot) == 1 else np.array(
            [min(p.bounds[0] for p in foot), min(p.bounds[1] for p in foot),
             max(p.bounds[2] for p in foot), max(p.bounds[3] for p in foot)])
        fx, fy = sorted([fb[2] - fb[0], fb[3] - fb[1]])[::-1]
        out += [check("stacking foot L (target 76.2)", fx, 75.9, 76.5), check("stacking foot W (target 56.2)", fy, 55.9, 56.5)]
    if lid is not None:
        l = load(lid)
        lx, ly = sorted(l.extents[:2])[::-1]
        out += [check("lid L", lx, 79.6, 80.4), check("lid W", ly, 59.6, 60.4),
                check("lid height (2 + 5 rim)", l.extents[2], 6.5, 7.5)]
        llo, lhi = l.bounds
        rim = section_xy(l, llo[2] + 4.5)
        if rim:
            rb = np.array([min(p.bounds[0] for p in rim), min(p.bounds[1] for p in rim),
                           max(p.bounds[2] for p in rim), max(p.bounds[3] for p in rim)])
            rx, ry = sorted([rb[2] - rb[0], rb[3] - rb[1]])[::-1]
            out += [check("lid rim outside L (target 76.2)", rx, 75.9, 76.5),
                    check("lid rim outside W (target 56.2)", ry, 55.9, 56.5)]
    return out


def m05(f):
    m = load(f["plate"])
    dims = np.sort(m.extents)
    out = [check("back plate width 50 (longest edge)", dims[-1], 49.5, 50.5)]
    best = None
    for ax in range(3):
        for t in np.linspace(m.bounds[0][ax] + 1, m.bounds[1][ax] - 1, 25):
            o = [0, 0, 0]; o[ax] = t
            n = [0, 0, 0]; n[ax] = 1
            s = m.section(plane_origin=o, plane_normal=n)
            if s is None:
                continue
            arc = fit_arc(dense_from_path(s, ax), 11.5, 13.5, tol=0.1, iters=1500)
            if arc and (best is None or arc[3] > best[3]):
                best = arc
    if best:
        out += [check("clamp inner Ø", 2 * best[0], 24.6, 25.4),
                check("wrap angle", best[2], 225, 260, "°"),
                check("opening", 2 * best[0] * math.sin(math.radians((360 - best[2]) / 2)), 20, 22)]
    else:
        out.append(flag("clamp Ø25 found", False))
    holes = []
    for ax in range(3):
        for t in np.linspace(m.bounds[0][ax] + 0.1, m.bounds[1][ax] - 0.1, 150):
            o = [0, 0, 0]; o[ax] = t
            n = [0, 0, 0]; n[ax] = 1
            s = m.section(plane_origin=o, plane_normal=n)
            if s is None:
                continue
            try:
                planar, _ = s.to_planar(check=False)
            except Exception:
                continue
            hs = [eq_diam(h) for h in interiors(planar.polygons_full) if 3.5 < eq_diam(h) < 9]
            if len(hs) >= 2:
                holes.append(hs)
    if holes:
        smallest = min(min(h) for h in holes)
        largest = max(max(h) for h in holes)
        out += [check("screw hole Ø", smallest, 4.2, 4.9), check("countersink Ø", largest, 7.2, 8.5)]
    else:
        out.append(flag("2 screw holes found", False))
    return out


def m06(f):
    out = []
    jar, lid = pick(f, "jar"), pick(f, "lid")
    out.append(flag("parts jar+lid present", jar is not None and lid is not None))
    if jar is None:
        return out
    j = load(jar)
    jd = sorted(j.extents[:2])
    out += [check("jar Ø", jd[0], 49.5, 54.5), check("jar height", j.extents[2], 59.5, 60.5)]
    jc = (j.bounds[0][:2] + j.bounds[1][:2]) / 2
    # thread: radial variation of the outer contour near the rim
    zs = np.linspace(j.bounds[0][2] + 1, j.bounds[1][2] - 0.3, 120)
    var = []
    for z in zs:
        polys = section_xy(j, z)
        r = radial_profile(polys, jc, outer=True, n=180) if polys else None
        var.append(np.nanmax(r) - np.nanmin(r) if r is not None else 0)
    var = np.array(var)
    threaded = zs[var > 0.6]
    out.append(check("thread length (radial variation)", (threaded.max() - threaded.min()) if len(threaded) else 0, 6, 60))
    out.append(check("thread depth", float(var.max()), 0.8, 3.0))
    if lid is not None and len(threaded):
        l = load(lid)
        lc = (l.bounds[0][:2] + l.bounds[1][:2]) / 2
        zj = float(np.median(threaded))
        rj = radial_profile(section_xy(j, zj), jc, outer=True, n=360)
        best = None
        for zl in np.linspace(l.bounds[0][2] + 3.5, l.bounds[1][2] - 0.5, 25):
            rl = radial_profile(section_xy(l, zl), lc, outer=False, n=360)
            if rl is None or np.all(np.isnan(rl)):
                continue
            v = np.nanmax(rl) - np.nanmin(rl)
            if best is None or v > best[0]:
                best = (v, rl)
        if best:
            rl = best[1]
            out.append(check("play at thread crests (lid minor - jar minor)", np.nanmin(rl) - np.nanmin(rj), 0.2, 0.7))
            out.append(check("play at thread root (lid root - jar crest)", np.nanmax(rl) - np.nanmax(rj), 0.2, 0.7))
        ro = radial_profile(section_xy(l, (l.bounds[0][2] + l.bounds[1][2]) / 2), lc, outer=True, n=720)
        out.append(check("knurl (outer variation of the lid)", float(np.nanmax(ro) - np.nanmin(ro)) if ro is not None else None, 0.4, 5))
    return out


def gear_checks(g, z, label):
    m = load(g)
    out = [check(f"{label} thickness", m.extents[2], 7.8, 8.2)]
    od = 1.5 * (z + 2)
    out.append(check(f"{label} tip Ø (target {od})", max(m.extents[:2]), od - 0.6, od + 0.3))
    ctr = (m.bounds[0][:2] + m.bounds[1][:2]) / 2
    polys = section_xy(m, m.bounds[0][2] + 4)
    r = radial_profile(polys, ctr, outer=True, n=1440) if polys else None
    out.append(check(f"{label} tooth count", count_peaks(r) if r is not None else None, z, z, "pcs"))
    bores = [eq_diam(h) for h in interiors(polys) if 3 < eq_diam(h) < 8]
    out.append(check(f"{label} bore Ø", bores[0] if bores else None, 5.1, 5.6))
    return out


def m07(f):
    out = []
    base, g15, g30 = pick(f, "base"), pick(f, "gear15"), pick(f, "gear30")
    out.append(flag("parts base/gear15/gear30 present", all([base, g15, g30])))
    if base:
        b = load(base)
        bx, by = sorted(b.extents[:2])[::-1]
        out += [check("plate L", bx, 99.6, 100.4), check("plate W", by, 59.6, 60.4),
                check("height plate + pins", b.extents[2], 13.6, 14.4)]
        pins = [p for p in section_xy(b, b.bounds[0][2] + 8) if 3 < eq_diam(p) < 7]
        out.append(check("pin count", len(pins), 2, 2, "pcs"))
        if len(pins) == 2:
            out.append(check("pin Ø", np.mean([eq_diam(p) for p in pins]), 4.8, 5.1))
            c = [np.array(p.centroid.coords[0]) for p in pins]
            out.append(check("centre distance", np.linalg.norm(c[0] - c[1]), 33.6, 33.9))
    if g15:
        out += gear_checks(g15, 15, "Rad15")
    if g30:
        out += gear_checks(g30, 30, "Rad30")
    return out


def m08(f):
    m = load(f["plate"])
    dims = np.sort(m.extents)
    bodies = m.split(only_watertight=False)
    out = [check("length along axis 40", min(dims, key=lambda d: abs(d - 40)), 39.5, 40.5),
           check("span of both leaves", dims[-1], 60, 72),
           check("separate bodies", len(bodies), 2, 2, "pcs")]
    if len(bodies) == 2:
        out.append(check("smallest gap between the bodies", min_gap(bodies[0], bodies[1]), 0.3, 0.55))
    out.append(check("height (flat)", dims[0], 2.9, 12))
    return out


def m09(f):
    m = load(f["plate"])
    lo, hi = m.bounds
    out = [check("height", m.extents[2], 149.5, 150.5)]
    c = (lo[:2] + hi[:2]) / 2

    def prof(z):
        polys = section_xy(m, z)
        if not polys:
            return None
        big = max(polys, key=lambda p: p.area)
        return radial_profile([big], np.array(big.centroid.coords[0]), outer=True, n=720)

    for z, want, lab in [(lo[2] + 3, 35, "Ø bottom"), (lo[2] + 90, 45, "Ø belly (60 %)"), (hi[2] - 0.6, 30, "Ø opening")]:
        r = prof(z)
        out.append(check(f"mean {lab} (target {2*want})", 2 * float(np.nanmean(r)) if r is not None else None, 2 * want - 2, 2 * want + 2))
    r = prof(lo[2] + 75)
    if r is not None:
        out.append(check("wave amplitude", (np.nanmax(r) - np.nanmin(r)) / 2, 3.2, 4.8))
        out.append(check("number of waves", count_peaks(r), 7, 7, "pcs"))
    # twist: follow the phase of the 7th harmonic step by step
    total, prev = 0.0, None
    for z in np.linspace(lo[2] + 3, hi[2] - 1, 60):
        r = prof(z)
        if r is None:
            continue
        ph = np.angle(np.sum((r - np.nanmean(r)) * np.exp(-1j * 7 * np.linspace(0, 2 * np.pi, len(r), endpoint=False))))
        ang = math.degrees(ph) / 7
        if prev is not None:
            d = (ang - prev + 360 / 14) % (360 / 7) - 360 / 14
            total += d
        prev = ang
    out.append(check("twist over the height (absolute)", abs(total), 80, 100, "°"))
    st = ray_stretches(m, [c[0], c[1], hi[2] + 5], [0, 0, -1])
    out.append(flag("open at the top, closed floor", len(st) >= 1 and abs((hi[2] + 5 - st[-1][1]) - lo[2]) < 0.1 and st[-1][0] > 50))
    if st:
        out.append(check("floor thickness", st[-1][1] - st[-1][0], 1.7, 2.3))
    st = ray_stretches(m, [c[0] - 100, c[1], lo[2] + 75], [1, 0, 0])
    out.append(check("wall (measured horizontally)", st[0][1] - st[0][0] if st else None, 1.0, 1.8))
    return out


def m10(f):
    out = []
    case, lid = pick(f, "case"), pick(f, "lid")
    out.append(flag("parts case+lid present", case is not None and lid is not None))
    if case is None:
        return out
    c = load(case)
    lo, hi = c.bounds
    cx, cy = sorted(c.extents[:2])[::-1]
    out += [check("case outside L (target 66)", cx, 65.5, 66.6), check("case outside W (target 36)", cy, 35.5, 36.6),
            check("case height without lid (about 28.6)", c.extents[2], 26.5, 31.5)]
    polys = section_xy(c, lo[2] + 4.5)
    bosses = [p for p in polys if 5 < eq_diam(p) < 7.5]
    holes = [h for h in interiors(polys) if 1.8 < eq_diam(h) < 2.8]
    out.append(check("standoffs", len(holes), 4, 4, "pcs"))
    if len(holes) == 4:
        pts = np.array([h.centroid.coords[0] for h in holes])
        ex = sorted([np.ptp(pts[:, 0]), np.ptp(pts[:, 1])])[::-1]
        out += [check("hole pattern L", ex[0], 53.7, 54.3), check("hole pattern W", ex[1], 23.7, 24.3),
                check("core hole Ø", np.mean([eq_diam(h) for h in holes]), 1.9, 2.5)]
    # USB-C: ray through the short end wall at board top + 2.25
    long_ax = 0 if c.extents[0] > c.extents[1] else 1
    ctr = (lo + hi) / 2
    zc = lo[2] + 2 + 5 + 1.6 + 2.25
    free = False
    for side in (-1, 1):
        o = ctr.copy(); o[2] = zc; o[long_ax] = (hi if side > 0 else lo)[long_ax] + side * 5
        d = [0, 0, 0]; d[long_ax] = -side
        st = ray_stretches(c, o, d)
        first = st[0][0] if st else 99
        if first > 5 + 3:  # first wall not hit -> cut-out
            free = True
    out.append(flag("USB-C cut-out in an end wall at board height", free))
    if lid is not None:
        l = load(lid)
        vents = [h for p in [section_xy(l, l.bounds[0][2] + 0.5)] for h in interiors(p)]
        out.append(check("vent slots in the lid", len(vents), 3, 200, "pcs"))
    return out


CHECKS = dict(zip(MODELS, [m01, m02, m03, m04, m05, m06, m07, m08, m09, m10]))


def generic(plate):
    m = load(plate)
    raw_wt = bool(m.is_watertight)
    if not raw_wt:  # remove slivers of 2 triangles without volume and check again
        parts = [b for b in m.split(only_watertight=False) if len(b.faces) > 4 and b.area > 0.5]
        m = trimesh.util.concatenate(parts)
        m.merge_vertices()
    bodies = m.split(only_watertight=False)
    return {
        "watertight_raw": raw_wt,
        "mesh_defect": (not raw_wt),
        "watertight": bool(m.is_watertight),
        "winding_consistent": bool(m.is_winding_consistent),
        "volume_mm3": round(float(m.volume), 1) if m.is_watertight else None,
        "bbox_mm": [round(float(x), 2) for x in m.extents],
        "z_min": round(float(m.bounds[0][2]), 3),
        "fits_a1": bool(np.all(m.extents <= BUILD)),
        "bodies": len(bodies),
        "triangles": int(len(m.faces)),
        "overhang_area_mm2": round(overhang_area(m), 1),
    }


def main():
    runs, out = Path(sys.argv[1]), Path(sys.argv[2])
    only = sys.argv[3:] or None
    res = json.loads(out.read_text()) if out.exists() else {}
    for sdir in sorted(p for p in runs.iterdir() if p.is_dir()):
        if only and sdir.name not in only:
            continue
        res[sdir.name] = {}
        for model in MODELS:
            d = sdir / model
            files = part_files(d)
            entry = {"files": list(files)}
            if "plate" not in files:
                entry["status"] = "missing"
            else:
                try:
                    entry["generic"] = generic(files["plate"])
                    entry["checks"] = CHECKS[model](files)
                    p = [c["pass"] for c in entry["checks"]]
                    entry["dim_ratio"] = round(sum(p) / len(p), 3)
                    entry["status"] = "measured"
                except Exception as e:  # log measurement errors, do not abort
                    entry["status"] = "error"
                    entry["error"] = f"{type(e).__name__}: {e}"
            res[sdir.name][model] = entry
            print(sdir.name, model, entry.get("status"), entry.get("dim_ratio"), entry.get("error", ""), flush=True)
    out.write_text(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
