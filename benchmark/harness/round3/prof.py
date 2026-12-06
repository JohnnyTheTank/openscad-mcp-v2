"""Radial profile (diameter) of an axisymmetric part in its position of use, per z."""
import sys, importlib.util, numpy as np, trimesh
from pathlib import Path
sp = importlib.util.spec_from_file_location("m1", Path(__file__).resolve().parents[2] / "eval" / "measure.py")
m1 = importlib.util.module_from_spec(sp); sp.loader.exec_module(m1)
m = trimesh.load(sys.argv[1]); step = float(sys.argv[2]) if len(sys.argv) > 2 else 2
c = m.bounds.mean(axis=0)[:2]
for z in np.arange(m.bounds[0][2] + 0.3, m.bounds[1][2], step):
    polys = m1.section_xy(m, z)
    rs = []
    for poly in polys:
        r = np.hypot(*(np.asarray(poly.exterior.coords) - c).T)
        ins = [round(2 * np.median(np.hypot(*(np.asarray(i.coords) - c).T)), 2) for i in poly.interiors]
        rs.append((round(2 * np.median(r), 2), ins))
    print(round(z, 1), rs)
