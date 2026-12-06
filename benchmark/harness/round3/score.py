"""Scoring for round 3 (100 per prompt and run; server score = mean of the two runs). Scheme: tasks/round3-hidden-checks.md.

Inputs (round3/eval/): measure.json, checks.json, slices.json, judge.json, agents_usage.json, ../runs/*/log.json
Output: ../results/results.json
"""
import json
from pathlib import Path

E = Path(__file__).parent
MODELS = ["21-kabelhalter", "22-gewuerzeinsatz", "23-saugeradapter", "24-sd-dose", "25-pflanztopf"]
# parametrics per prompt (5 = user dimensions named and effective, 2.5 = named, but the shape does not follow)
PARAM = {
    "openscad-r1": {"23-saugeradapter": 2.5},
    "openscad-r2": {"23-saugeradapter": 2.5, "25-pflanztopf": 2.5},
    "build123d-r1": {"23-saugeradapter": 2.5},
    "build123d-r2": {"23-saugeradapter": 2.5, "25-pflanztopf": 2.5},
}


def load(name, default=None):
    p = E / name
    return json.loads(p.read_text()) if p.exists() else default


measure, checks, slices = load("measure.json"), load("checks.json"), load("slices.json")
judge, usage = load("judge.json", {}), load("agents_usage.json")
runs = sorted(measure)
logs = {r: {e["model"]: e for e in json.loads((E.parent / "runs" / r / "log.json").read_text())} for r in runs}


def server_of(run):
    return run.rsplit("-", 1)[0]


def score(run, m):
    me, lg = measure[run][m], logs[run].get(m, {})
    g = me.get("generic", {})
    out = {"status": lg.get("status", "?")}
    if not (me.get("status") == "measured" and g.get("watertight") and lg.get("status") != "failed"):
        out.update(gate=False, fit=0, func=0, print=0, judge=0, eff=0, param=0, total=0)
        return out
    out["gate"] = True
    cs = checks[run][m]
    pc = [c for c in cs if c["check"].startswith("P")]
    fc = [c for c in cs if c["check"].startswith("F")]
    out["fit"] = round(25 * sum(c["pass"] for c in pc) / len(pc), 2)
    out["failed_checks"] = [c["check"] + ": " + str(c["value"]) for c in cs if not c["pass"]]
    fn = me.get("function", {})
    inter_ok = (fn.get("interference_mm3") or 0) <= 1 and not fn.get("interference_unknown_pairs")
    out["func"] = round(5 * sum(c["pass"] for c in fc) / max(len(fc), 1) + (5 if inter_ok else 0), 2)
    # Druckbarkeit 20
    sl = slices[run][m]
    areas = [measure[x][m]["generic"]["overhang_area_mm2"] for x in runs]
    a = g["overhang_area_mm2"]
    warn = sl.get("warning") or ("" if g.get("fits_a1", True) else "does not fit the bed")
    p = (8 if sl.get("ok") else 0) + (6 if sl.get("ok") and not warn else 0) + 6 * (min(areas) + 20) / (a + 20)
    if g.get("mesh_defect"):
        p -= 4
    out["print"] = round(max(p, 0), 2)
    out["overhang_mm2"] = a
    # Juror 30
    j = judge.get(run, {}).get(m)
    out["judge"] = round(30 * ((j["wish"] + j["useful"] + j["look"]) / 3) / 5, 2) if j else 0
    out["judge_raw"] = j
    # efficiency 10: tokens 4, time 3 (per run, shared across prompts), server calls 3 (per prompt)
    bt = min(usage[x]["tokens"] for x in runs)
    bd = min(usage[x]["duration_s"] for x in runs)
    calls = {x: logs[x][m].get("server_tool_calls") or 1 for x in runs}
    out["eff"] = round(4 * bt / usage[run]["tokens"] + 3 * bd / usage[run]["duration_s"] + 3 * min(calls.values()) / calls[run], 2)
    out["param"] = PARAM.get(run, {}).get(m, 5.0)
    out["total"] = round(sum(out[k] for k in ("fit", "func", "print", "judge", "eff", "param")), 2)
    out["grams"], out["print_time_min"] = sl.get("grams"), round(sl.get("time_s", 0) / 60, 1)
    out["server_tool_calls"], out["errors"] = lg.get("server_tool_calls"), lg.get("errors")
    return out


res = {"runs": {}, "servers": {}, "models": MODELS}
for r in runs:
    per = {m: score(r, m) for m in MODELS}
    res["runs"][r] = {"total": round(sum(v["total"] for v in per.values()), 1), "models": per,
                      "agent": usage[r], "grams": round(sum(v.get("grams") or 0 for v in per.values()), 1)}
for s in sorted({server_of(r) for r in runs}):
    rr = [r for r in runs if server_of(r) == s]
    tots = [res["runs"][r]["total"] for r in rr]
    res["servers"][s] = {
        "total": round(sum(tots) / len(tots), 1), "runs": dict(zip(rr, tots)), "spread": round(max(tots) - min(tots), 1),
        "models": {m: round(sum(res["runs"][r]["models"][m]["total"] for r in rr) / len(rr), 2) for m in MODELS},
        "parts": {k: round(sum(res["runs"][r]["models"][m][k] for r in rr for m in MODELS) / len(rr), 1)
                  for k in ("fit", "func", "print", "judge", "eff", "param")},
        "tokens": round(sum(usage[r]["tokens"] for r in rr) / len(rr)),
        "duration_s": round(sum(usage[r]["duration_s"] for r in rr) / len(rr)),
    }
res["ranking"] = sorted(res["servers"], key=lambda s: -res["servers"][s]["total"])
(E.parent / "results").mkdir(exist_ok=True)
(E.parent / "results" / "results.json").write_text(json.dumps(res, indent=1, ensure_ascii=False))
for s in res["ranking"]:
    v = res["servers"][s]
    print(f"{s:12s} {v['total']:6.1f} runs={v['runs']} spread={v['spread']} {v['parts']}")
for r in runs:
    print(r, {m: res["runs"][r]["models"][m]["total"] for m in MODELS})
