import sys, numpy as np, trimesh
from pathlib import Path
d = Path(sys.argv[1])
ms = [trimesh.load(f) for f in sorted(d.glob("asm_*.stl"))]
m = trimesh.util.concatenate(ms)
(x0,y0,z0),(x1,y1,z1) = m.bounds
# cradle axis: along the longer side of a single part? Profile across the jar axis = along the row (X, width 300)
ax = 0 if (x1-x0) > (y1-y0) else 1
other = 1-ax
lo, hi = m.bounds[0][ax], m.bounds[1][ax]
mid = (m.bounds[0][other]+m.bounds[1][other])/2
t = np.arange(lo+0.25, hi, 0.25)
o = np.zeros((len(t),3)); o[:,ax]=t; o[:,other]=mid; o[:,2]=z1+5
loc, ri, _ = m.ray.intersects_location(o, np.tile([0,0,-1],(len(o),1)), multiple_hits=False)
h = np.full(len(t), np.nan); h[ri] = loc[:,2]
# cradles = connected ranges below (max - 2)
top = np.nanmax(h); low = h < top - 3
segs=[]; i=0
while i < len(t):
    if low[i]:
        j=i
        while j+1 < len(t) and low[j+1]: j+=1
        xs, zs = t[i:j+1], h[i:j+1]
        ok = ~np.isnan(zs)
        A = np.c_[2*xs[ok], 2*zs[ok], np.ones(ok.sum())]; b = xs[ok]**2+zs[ok]**2
        cx, cz, c = np.linalg.lstsq(A,b,rcond=None)[0]; r = np.sqrt(c+cx**2+cz**2)
        segs.append((round(t[j]-t[i],1), round(top-np.nanmin(zs),1), round(r,2)))
        i=j+1
    else: i+=1
print("top", round(top,1), "cradles (width, depth, fit radius):", segs)
