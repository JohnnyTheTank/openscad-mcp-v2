"""Merges partial results: parts/measure_*.json -> measure.json, parts/slices_*.json -> slices.json,
agent_usage.json (halves A+B) + runs/<run>/log.json -> agents.json. Run from round2/: python3 eval/merge.py"""
import glob
import json
from pathlib import Path

E = Path(__file__).parent
R = E.parent / "runs"

measure = {}
for p in sorted(glob.glob(str(E / "parts" / "measure_*.json"))):
    measure.update(json.loads(Path(p).read_text()))
(E / "measure.json").write_text(json.dumps(measure, indent=1, ensure_ascii=False))

slices = {}
for p in sorted(glob.glob(str(E / "parts" / "slices_*.json"))):
    for run, d in json.loads(Path(p).read_text()).items():
        slices.setdefault(run, {}).update(d)
(E / "slices.json").write_text(json.dumps(slices, indent=1, ensure_ascii=False))

usage = json.loads((E / "agent_usage.json").read_text())
agents = {}
for key, u in usage.items():
    run = key.rsplit("-", 1)[0]
    a = agents.setdefault(run, {"duration_s": 0, "tokens": 0, "tool_uses": 0, "halves": []})
    for k in ("duration_s", "tokens", "tool_uses"):
        a[k] += u[k]
    a["halves"].append(key.rsplit("-", 1)[1])
for run, a in agents.items():
    lp = R / run / "log.json"
    a["log"] = json.loads(lp.read_text()) if lp.exists() else []
(E / "agents.json").write_text(json.dumps(agents, indent=1, ensure_ascii=False))

print("measure:", {r: len(v) for r, v in measure.items()})
print("slices:", {r: len(v) for r, v in slices.items()})
print("agents:", {r: (a["halves"], len(a["log"])) for r, a in agents.items()})
