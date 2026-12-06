import sys, numpy as np, trimesh
m = trimesh.load(sys.argv[1]); (x0,y0,z0),(x1,y1,z1) = m.bounds
xs = np.arange(x0+0.1, x1, 0.25); ys = np.arange(y0+0.1, y1, 0.5)
X, Y = np.meshgrid(xs, ys); o = np.c_[X.ravel(), Y.ravel(), np.full(X.size, z1+5)]
loc, ri, _ = m.ray.intersects_location(o, np.tile([0,0,-1],(len(o),1)), multiple_hits=True)
gaps = {}
for i in np.unique(ri):
    z = np.sort(loc[ri==i][:,2])[::-1]
    # pairs (entry, exit): free intervals between exit k and entry k+1
    for k in range(1, len(z)-1, 2):
        g = z[k]-z[k+1]
        if 20 < g < 30: gaps.setdefault(round(g,1), []).append(tuple(o[i][:2]))
w = sorted(gaps)
print("clamp free heights (20..30) found:", [(g, len(gaps[g])) for g in w][:12])
if w:
    main = max(gaps, key=lambda g: len(gaps[g]))
    pts = np.array(gaps[main]); print("main gap", main, "area cells", len(pts), "reach along x", round(np.ptp(pts[:,0]),1), "along y", round(np.ptp(pts[:,1]),1))
