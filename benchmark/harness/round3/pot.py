import sys, numpy as np, trimesh, manifold3d as mf
from pathlib import Path
d = Path(sys.argv[1])
fs = sorted(d.glob("asm_*.stl"))
pot = next(trimesh.load(f) for f in fs if "saucer" not in f.name and "untersetzer" not in f.name)
sau = next(trimesh.load(f) for f in fs if "saucer" in f.name or "untersetzer" in f.name)
def man(m): return mf.Manifold(mf.Mesh(vert_properties=np.asarray(m.vertices,np.float32), tri_verts=np.asarray(m.faces,np.uint32)))
P = man(pot); c = pot.bounds.mean(axis=0)
nursery = lambda z: mf.Manifold.cylinder(80, 32.5, 45, 128).translate((c[0], c[1], z))
# Anzuchttopf von oben absenken bis Kontakt
lo, hi = pot.bounds[0][2]-1, pot.bounds[1][2]+1
for _ in range(40):
    mid = (lo+hi)/2
    if (P ^ nursery(mid)).volume() > 0.5: lo = mid
    else: hi = mid
seat = hi
print("nursery seat z", round(seat,2), "nursery rim", round(seat+80,2), "pot rim", round(pot.bounds[1][2],2),
      "rim overshoot", round(seat+80-pot.bounds[1][2],2), "gap at seat", round(P.min_gap(nursery(seat+0.01), 10),2))
# drain holes: vertical rays through the pot floor
xs = np.linspace(-40, 40, 161); X, Y = np.meshgrid(xs, xs); ins = np.hypot(X,Y) < 32
o = np.c_[X[ins]+c[0], Y[ins]+c[1], np.full(ins.sum(), seat+5)]
dn = np.tile([0,0,-1], (len(o),1))
hit = pot.ray.intersects_any(o, dn)
holes = o[~hit]
print("ray points through pot floor:", len(holes), "of", len(o), "(0.5 mm grid)")
if len(holes):
    loc, ri, _ = sau.ray.intersects_location(holes, np.tile([0,0,-1],(len(holes),1)), multiple_hits=False)
    print("  water falls onto saucer at z", np.round(np.unique(np.round(loc[:,2],1)),1)[:8])
# saucer: rim and floor
so = sau.bounds; sc = sau.bounds.mean(axis=0)
o2 = np.c_[np.linspace(sc[0], so[1][0]+1, 400), np.full(400, sc[1]), np.full(400, so[1][2]+5)]
loc, ri, _ = sau.ray.intersects_location(o2, np.tile([0,0,-1],(400,1)), multiple_hits=False)
h = np.full(400, np.nan); h[ri] = loc[:,2]
print("saucer floor z (min)", round(np.nanmin(h),2), "rim top", round(np.nanmax(h),2), "rim height above floor", round(np.nanmax(h)-np.nanmin(h),2))
pf = pot.section(plane_origin=[0,0,pot.bounds[0][2]+0.2], plane_normal=[0,0,1])
print("pot foot extent", np.round(pf.extents[:2],1) if pf is not None else None, "saucer outer", np.round(sau.extents[:2],1),
      "pot bottom z", round(pot.bounds[0][2],2))
