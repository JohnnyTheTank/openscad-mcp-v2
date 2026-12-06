"""Scoring for round 1 of the MCP benchmark (100 points per model, 1000 per server).

Inputs (all in eval/): measure.json, slices.json, judge.json, agents.json, parametric.json
Output: ../results/results.json
"""
import json
from pathlib import Path

E = Path(__file__).parent
MODELS = ["01-kalibrierwuerfel", "02-kabelhalter", "03-handystaender", "04-stapelbox",
          "05-besenhalter", "06-schraubdose", "07-getriebe", "08-scharnier",
          "09-twist-vase", "10-platinengehaeuse"]
LEVEL = {m: (1 if i < 2 else 2 if i < 5 else 3 if i < 8 else 4) for i, m in enumerate(MODELS)}


def load(name, default=None):
    p = E / name
    return json.loads(p.read_text()) if p.exists() else default


measure = load("measure.json")
slices = load("slices.json")
judge = load("judge.json", {})          # {server: {model: {"form": 1-5, "detail": 1-5, "note": ...}}}
agents = load("agents.json")            # {server: {"duration_s", "tool_uses", "tokens", "log": [...]}}
param = load("parametric.json")         # {server: {"score": 0-10, "why": ...}}
servers = sorted(measure)


def log_entry(s, m):
    return next((e for e in agents[s]["log"] if e["model"] == m), {})


def score_model(s, m):
    me = measure[s].get(m, {})
    sl = slices.get(s, {}).get(m, {})
    lg = log_entry(s, m)
    g = me.get("generic", {})
    gate = me.get("status") == "measured" and g.get("watertight") and lg.get("status") != "failed"
    out = {"gate": bool(gate)}
    if not gate:
        out.update(dim=0, print=0, judge=0, eff=0, param=0, total=0)
        return out
    # dimensions 30
    out["dim"] = round(30 * me["dim_ratio"], 2)
    # printability 25: slice ok 10, no warning 10, overhang area relative to the best server 5
    areas = [measure[x][m]["generic"]["overhang_area_mm2"] for x in servers
             if measure[x].get(m, {}).get("generic")]
    a = g["overhang_area_mm2"]
    out["overhang_mm2"] = a
    p = (10 if sl.get("ok") else 0) + (10 if sl.get("ok") and not sl.get("warning") else 0)
    p += 5 * (min(areas) + 20) / (a + 20)
    if g.get("mesh_defect"):  # mesh watertight only after removing degenerate triangles
        p -= 5
    out["print"] = round(p, 2)
    # judge 25: mean of form and detail (1-5)
    j = judge.get(s, {}).get(m)
    out["judge"] = round(25 * ((j["form"] + j["detail"]) / 2) / 5, 2) if j else None
    # efficiency 10: failed calls per model (4) + total agent effort relative to the best (6, from agents.json)
    err = lg.get("errors", 0) or 0
    e_model = 4 if err == 0 else 2.5 if err == 1 else 1 if err <= 3 else 0
    best_t = min(agents[x]["duration_s"] for x in servers)
    best_k = min(agents[x]["tokens"] for x in servers)
    e_srv = 3 * best_t / agents[s]["duration_s"] + 3 * best_k / agents[s]["tokens"]
    out["eff"] = round(e_model + e_srv, 2)
    # Parametrik 10
    out["param"] = param[s]["score"]
    out["total"] = round(sum(v for k, v in out.items() if k in ("dim", "print", "judge", "eff", "param") and v), 2)
    out["slice_time_min"] = round(sl.get("time_s", 0) / 60, 1)
    out["grams"] = sl.get("grams")
    out["slice_warning"] = sl.get("warning", "")
    return out


res = {"servers": {}, "models": MODELS, "levels": LEVEL}
for s in servers:
    per = {m: score_model(s, m) for m in MODELS}
    tot = round(sum(v["total"] for v in per.values()), 1)
    by_level = {lv: round(sum(per[m]["total"] for m in MODELS if LEVEL[m] == lv), 1) for lv in (1, 2, 3, 4)}
    parts = {k: round(sum(per[m][k] or 0 for m in MODELS), 1) for k in ("dim", "print", "judge", "eff", "param")}
    res["servers"][s] = {"total": tot, "by_level": by_level, "parts": parts,
                         "success": sum(per[m]["gate"] for m in MODELS), "models": per,
                         "agent": {k: agents[s][k] for k in ("duration_s", "tool_uses", "tokens")},
                         "param_why": param[s]["why"]}
res["ranking"] = sorted(servers, key=lambda s: -res["servers"][s]["total"])
out = E.parent / "results" / "results.json"
out.write_text(json.dumps(res, indent=1, ensure_ascii=False))
for s in res["ranking"]:
    r = res["servers"][s]
    print(f"{s:11s} {r['total']:7.1f}  {r['parts']}  levels={r['by_level']}")
