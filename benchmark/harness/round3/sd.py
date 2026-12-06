import sys, importlib.util, numpy as np, trimesh
from pathlib import Path
from shapely.ops import unary_union
sp = importlib.util.spec_from_file_location("m1", Path(__file__).resolve().parents[2] / "eval" / "measure.py")
m1 = importlib.util.module_from_spec(sp); sp.loader.exec_module(m1)
d = Path(sys.argv[1])
box = trimesh.load(next(d.glob("asm_b*.stl"))); lid = trimesh.load(next(d.glob("asm_lid*.stl")))
# cavity floor and underside of the lid
c = box.bounds.mean(axis=0)
R = (box.bounds[1][0]-box.bounds[0][0])/2
xs = np.linspace(-R, R, 120)
X, Y = np.meshgrid(xs, xs)
pts = np.c_[X.ravel()+c[0], Y.ravel()+c[1]]
top = max(box.bounds[1][2], lid.bounds[1][2]) + 5
o = np.c_[pts, np.full(len(pts), top)]
loc, ri, _ = box.ray.intersects_location(o, np.tile([0,0,-1], (len(o),1)), multiple_hits=False)
fl = np.full(len(o), np.nan); fl[ri] = loc[:,2]
inner = np.hypot(X.ravel(), Y.ravel()) < R*0.75
zf = np.nanmin(fl[inner]); deep = inner & (fl < zf + 0.3)
lo = np.c_[pts[deep], np.full(deep.sum(), zf+0.05)]
loc2, ri2, _ = lid.ray.intersects_location(lo, np.tile([0,0,1], (len(lo),1)), multiple_hits=False)
print("floor", round(zf,2), "deep points", deep.sum(), "min ceiling-floor", round(float(loc2[:,2].min()-zf),2) if len(loc2) else None,
      "rim z", round(box.bounds[1][2],2))
# thread play: horizontal sections in the overlap zone
z0, z1 = lid.bounds[0][2], box.bounds[1][2]
res = []
for z in np.linspace(z0+0.2, z1-0.2, 40):
    a = unary_union(m1.section_xy(box, z)); b = unary_union(m1.section_xy(lid, z))
    if a.is_empty or b.is_empty: continue
    res.append((round(z,2), round(a.distance(b),3), round(a.intersection(b).area,3)))
print("gap per z (z, horiz. distance, overlap area):", res)
