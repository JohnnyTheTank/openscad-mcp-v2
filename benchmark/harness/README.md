# Harness

The scripts that measured and scored the three rounds. They are the originals with comments and check labels translated to English; logic, thresholds and model ids are unchanged. They expect the work-folder layout in `../reproduce.md`: `round1/` goes to `<WORK>/eval/`, `round2/` to `<WORK>/round2/eval/`, `round3/` to `<WORK>/round3/eval/`. Later rounds load the helpers of earlier ones through those relative paths.

| File | Does |
|---|---|
| `round1/measure.py` | generic mesh data (watertight, slivers, bed fit, overhang area) and the dimension checks of models 01-10; shared helpers for sections, circle fits and rays |
| `round1/score.py` | points of round 1 → `<WORK>/results/results.json` |
| `round1/render.sh`, `round1/render_all.sh` | uniform OpenSCAD renders of each plate (iso, top, front) |
| `round2/measure.py` | dimension checks of models 11-20 and the function checks on the `asm_*` files: interpenetration per pair and gap per fit (manifold3d), body counts for print-in-place |
| `round2/merge.py` | merges partial measure and slice files and the two agent halves per run |
| `round2/judge_merge.py` | unblinds the two judge files into `judge.json` |
| `round2/score.py` | points of round 2 → `<WORK>/round2/results/results.json` |
| `round2/render_run.sh`, `round3/render_run.sh` | plate render plus assembled or in-use pose from two sides, one colour per part |
| `round3/measure.py` | generic mesh data over all plates and interference of the asm parts |
| `round3/clamp.py`, `cradle.py`, `prof.py`, `sd.py`, `pot.py` | helpers for the hidden checks of prompts 21-25 |
| `round3/score.py` | points of round 3 → `<WORK>/round3/results/results.json`; the `PARAM` table holds the parametrics results |
| `requirements.txt` | the Python packages and versions used |

Run every Python script with `python -I` from its own folder. The measure scripts ran on Python 3.14. `round2/score.py` ran on Python 3.11; newer versions sum floats more exactly and shift four round-2 totals by 0.1 (see `../reproduce.md`).
