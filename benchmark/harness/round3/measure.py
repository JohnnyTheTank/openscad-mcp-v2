"""Round 3: automatic measurement (mesh, build volume, overhang, interpenetration of the asm parts).

The check values P1..P5/F from hidden-checks.md are measured per result with sections and the helper
scripts (checks.json, with value and note); this file only produces the automatic parts.

Usage: python -I measure.py ../runs measure.json [run ...]
"""
import importlib.util
import itertools
import json
import sys
from pathlib import Path

import trimesh

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("measure_r2", HERE.parents[1] / "round2" / "eval" / "measure.py")
m2 = importlib.util.module_from_spec(_spec)  # helpers from round 2 (which load round 1)
_spec.loader.exec_module(m2)
load, generic, inter_volume, to_manifold, gap = m2.load, m2.generic, m2.inter_volume, m2.to_manifold, m2.gap

MODELS = ["21-kabelhalter", "22-gewuerzeinsatz", "23-saugeradapter", "24-sd-dose", "25-pflanztopf"]


def plates(d):
    return sorted(p for p in d.glob("plate*.stl"))


def asm_files(d):
    return sorted(d.glob("asm_*.stl"))


def plate_generic(ps):
    """generic() per plate; sums and worst values over all plates."""
    gs = [generic(p) for p in ps]
    for g, p in zip(gs, ps):
        if not g.get("watertight"):
            mm = to_manifold(load(p))
            if mm is not None:
                g.update(watertight=True, watertight_via="manifold3d", volume_mm3=round(float(mm.volume()), 1))
    return {
        "plates": len(gs),
        "watertight": all(g["watertight"] for g in gs),
        "mesh_defect": any(g["mesh_defect"] for g in gs),
        "fits_a1": all(g["fits_a1"] for g in gs),
        "z_min": min(g["z_min"] for g in gs),
        "overhang_area_mm2": round(sum(g["overhang_area_mm2"] for g in gs), 1),
        "volume_mm3": round(sum(g["volume_mm3"] or 0 for g in gs), 1),
        "bbox_mm": [g["bbox_mm"] for g in gs],
        "bodies": sum(g["bodies"] for g in gs),
        "per_plate": gs,
    }


def function(d):
    fs = asm_files(d)
    ms = [(f.stem, load(f)) for f in fs]
    out = {"asm_files": [f.name for f in fs], "parts": {}}
    for n, m in ms:
        out["parts"][n] = {"bbox_min": [round(float(x), 2) for x in m.bounds[0]],
                           "bbox_max": [round(float(x), 2) for x in m.bounds[1]],
                           "watertight": bool(m.is_watertight)}
    pairs, inter, unknown = [], 0.0, 0
    for (na, a), (nb, b) in itertools.combinations(ms, 2):
        v = inter_volume(a, b)
        g = None
        if v is not None and v <= 1:
            try:
                g = round(gap(a, b), 3)
            except Exception:
                g = None
        pairs.append({"a": na, "b": nb, "inter_mm3": None if v is None else round(v, 3), "gap": g})
        if v is None:
            unknown += 1
        else:
            inter += v
    out.update(pairs=pairs, interference_mm3=round(inter, 3), interference_unknown_pairs=unknown)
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
            ps = plates(d) if d.exists() else []
            entry = {"files": sorted(p.name for p in d.glob("*"))} if d.exists() else {"files": []}
            if not ps:
                entry["status"] = "missing"
            else:
                try:
                    entry["generic"] = plate_generic(ps)
                except Exception as e:
                    entry["generic_error"] = repr(e)
                try:
                    entry["function"] = function(d)
                except Exception as e:
                    entry["function_error"] = repr(e)
                entry["status"] = "measured"
            res[rdir.name][model] = entry
            g = entry.get("generic", {})
            print(rdir.name, model, entry["status"], g.get("watertight"), g.get("fits_a1"), g.get("overhang_area_mm2"),
                  entry.get("function", {}).get("interference_mm3"), flush=True)
    out.write_text(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
