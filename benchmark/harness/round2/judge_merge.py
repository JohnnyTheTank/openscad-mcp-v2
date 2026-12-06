"""Unblinds the judge files judge_blind_*.json with blind/key.json and writes judge.json {run: {model: {...}}}."""
import glob
import json
from pathlib import Path

E = Path(__file__).parent
key = json.loads((E / "blind" / "key.json").read_text())
judge = {}
for p in sorted(glob.glob(str(E / "judge_blind_*.json"))):
    for model, cands in json.loads(Path(p).read_text()).items():
        for letter, v in cands.items():
            judge.setdefault(key[model][letter], {})[model] = {**v, "letter": letter}
(E / "judge.json").write_text(json.dumps(judge, indent=1, ensure_ascii=False))
print({r: len(v) for r, v in judge.items()})
