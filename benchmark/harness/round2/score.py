"""Scoring for round 2 (100 points per model and run; server score = mean of the two runs).

Inputs (round2/eval/): measure.json, slices.json, judge.json, agents.json, parametric.json
Output: ../results/results.json
"""
import json
from pathlib import Path

E = Path(__file__).parent
MODELS = ["11-gridfinity", "12-gehaeuse", "13-schraubstock", "14-kugelgelenk", "15-malteserkreuz",
          "16-planetengetriebe", "17-schneckengetriebe", "18-rollenlager", "19-energiekette", "20-radiallufter"]
LEVEL = {m: (5 if i < 5 else 6) for i, m in enumerate(MODELS)}
PIP = {"18-rollenlager", "19-energiekette"}
PIP_FUNC = ("bodies", "links", "gap")  # for print-in-place models these checks count towards function


def load(name, default=None):
    p = E / name
    return json.loads(p.read_text()) if p.exists() else default


measure = load("measure.json", {})
slices = load("slices.json", {})
judge = load("judge.json", {})        # {run: {model: {"form", "detail", "note"}}}
agents = load("agents.json", {})      # {run: {"duration_s", "tokens", "tool_uses", "log": [...]}}
param = load("parametric.json", {})   # {server: {"score", "why"}}
runs = sorted(measure)


def server_of(run):
    return run.rsplit("-", 1)[0]


def log_entry(run, m):
    return next((e for e in agents.get(run, {}).get("log", []) if e.get("model") == m), {})


def split_checks(m, checks):
    if m not in PIP:
        return checks, []
    f = [c for c in checks if any(k in c["check"] for k in PIP_FUNC)]
    return [c for c in checks if c not in f], f


def score_model(run, m):
    me = measure[run].get(m, {})
    sl = slices.get(run, {}).get(m, {})
    lg = log_entry(run, m)
    g = me.get("generic", {})
    gate = me.get("status") == "measured" and g.get("watertight") and lg.get("status") != "failed"
    out = {"gate": bool(gate), "status": lg.get("status", "?")}
    if not gate:
        out.update(dim=0, func=0, print=0, judge=0, eff=0, param=0, total=0)
        return out
    dims, fchecks = split_checks(m, me.get("checks", []))
    out["dim"] = round(25 * (sum(c["pass"] for c in dims) / len(dims) if dims else 0), 2)
    # Funktion 15
    fn = me.get("function", {})
    if m in PIP:
        out["func"] = round(15 * (sum(c["pass"] for c in fchecks) / len(fchecks) if fchecks else 0), 2)
    else:
        inter = fn.get("interference_mm3")
        unknown = fn.get("interference_unknown_pairs", 0)
        if inter is None:
            pi = 0
        elif inter <= 1 and not unknown:
            pi = 6
        elif inter <= 1:
            pi = 3
        elif inter <= 10:
            pi = 4
        elif inter <= 50:
            pi = 2
        else:
            pi = 0
        gaps = fn.get("gaps", [])
        pg = 6 * (sum(x["pass"] for x in gaps) / len(gaps)) if gaps else 0
        out["func"] = round(3 * fn.get("asm_ratio", 0) + pi + pg, 2)
        out["interference_mm3"] = inter
    # Druckbarkeit 20
    areas = [measure[x][m]["generic"]["overhang_area_mm2"] for x in runs if measure[x].get(m, {}).get("generic")]
    a = g["overhang_area_mm2"]
    warn = sl.get("warning") or ("" if g.get("fits_a1", True) else "plate does not fit the A1 bed (256 mm)")
    p = (8 if sl.get("ok") else 0) + (6 if sl.get("ok") and not warn else 0)
    p += 6 * (min(areas) + 20) / (a + 20)
    if g.get("mesh_defect"):
        p -= 4
    out["print"] = round(max(p, 0), 2)
    out["overhang_mm2"] = a
    # Juror 20
    j = judge.get(run, {}).get(m)
    out["judge"] = round(20 * ((j["form"] + j["detail"]) / 2) / 5, 2) if j else 0
    # Effizienz 10
    err = lg.get("errors", 0) or 0
    e_model = 4 if err == 0 else 2.5 if err == 1 else 1 if err <= 3 else 0
    best_t = min(agents[x]["duration_s"] for x in runs if x in agents)
    best_k = min(agents[x]["tokens"] for x in runs if x in agents)
    a_run = agents.get(run)
    e_srv = (3 * best_t / a_run["duration_s"] + 3 * best_k / a_run["tokens"]) if a_run else 0
    out["eff"] = round(e_model + e_srv, 2)
    out["param"] = param.get(server_of(run), {}).get("score", 0)
    out["total"] = round(sum(out[k] for k in ("dim", "func", "print", "judge", "eff", "param")), 2)
    out["slice_time_min"] = round(sl.get("time_s", 0) / 60, 1)
    out["grams"] = sl.get("grams")
    out["slice_warning"] = warn
    return out


res = {"runs": {}, "servers": {}, "models": MODELS, "levels": LEVEL}
for r in runs:
    per = {m: score_model(r, m) for m in MODELS}
    res["runs"][r] = {"total": round(sum(v["total"] for v in per.values()), 1), "models": per,
                      "success": sum(v["gate"] for v in per.values()),
                      "agent": {k: agents.get(r, {}).get(k) for k in ("duration_s", "tool_uses", "tokens")}}
for s in sorted({server_of(r) for r in runs}):
    rr = [r for r in runs if server_of(r) == s]
    tots = [res["runs"][r]["total"] for r in rr]
    per_model = {m: round(sum(res["runs"][r]["models"][m]["total"] for r in rr) / len(rr), 2) for m in MODELS}
    parts = {k: round(sum(res["runs"][r]["models"][m][k] or 0 for r in rr for m in MODELS) / len(rr), 1)
             for k in ("dim", "func", "print", "judge", "eff", "param")}
    res["servers"][s] = {"total": round(sum(tots) / len(tots), 1), "runs": dict(zip(rr, tots)),
                         "spread": round(max(tots) - min(tots), 1), "models": per_model, "parts": parts,
                         "by_level": {lv: round(sum(per_model[m] for m in MODELS if LEVEL[m] == lv), 1) for lv in (5, 6)},
                         "success": sum(res["runs"][r]["success"] for r in rr),
                         "param_why": param.get(s, {}).get("why", "")}
res["ranking"] = sorted(res["servers"], key=lambda s: -res["servers"][s]["total"])
out = E.parent / "results" / "results.json"
out.write_text(json.dumps(res, indent=1, ensure_ascii=False))
for s in res["ranking"]:
    v = res["servers"][s]
    print(f"{s:11s} {v['total']:7.1f}  runs={v['runs']}  spread={v['spread']}  {v['parts']}")
