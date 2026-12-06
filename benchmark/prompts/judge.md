# Blind-judge prompts

Each judge is a fresh sub-agent with read access to the spec and to anonymous images only. Letters are drawn at random per model, so a letter says nothing about the server or run. The key stays outside the judge's reach until the scores are written. Rounds 1 and 3 were in German and are translated here; round 2 was in English.

## Round 1: one judge, 5 candidates per model

Images: `eval/blind/<model>/<letter>-{iso,top,front}.png`, the print plate rendered by `../harness/round1/render.sh`.

```text
You are a blind judge in a comparison of 3D models for FDM printing. Five anonymous candidates (A-E) each built the same 10 models to the same specification. The letters are drawn anew for every model: A in model 01 is not the same candidate as A in model 02. Do not try to find out who is who.

Read only:
- the specification <WORK>/specs.md
- the images in <WORK>/eval/blind/<model>/<letter>-{iso,top,front}.png

Do not open any other files under the work folder, in particular not runs/, eval/key.json or other JSON files. The images show every model in its print orientation (z = bed) with identical camera and colour. "top" is the top view, "front" the view from the front (-Y). Multi-part models lie side by side as a print plate.

For every model, rate every candidate with two marks from 1 to 5:
- form: how well the model meets the specification in form and function (all required features present, correctly placed, plausibly functional: do the gears mesh, does the hinge move, does the cable channel sit right?)
- detail: quality of execution and printability as far as visible: clean geometry, sensible print orientation, no obvious unsupported overhangs, considered details such as chamfers and fillets, proportions.
Compare the five candidates of a model directly and use the whole scale. 5 means "nothing to criticise", 3 "meets the essentials with clear weaknesses", 1 "misses the task".

Write the result as JSON to <WORK>/eval/judge_blind.json in this form:
{"01-kalibrierwuerfel": {"A": {"form": 4, "detail": 5, "note": "short reason"}, "B": {...}, ...}, "02-kabelhalter": {...}, ...}
All 10 models and all 5 letters must be present. Rewrite the file after every model.

Your last message: per model one line with the best and the weakest letter and the reason.
```

## Round 2: two judges (models 11-15 and 16-20), 10 candidates per model

Images from `../harness/round2/render_run.sh`: `<letter>-asm.png` (assembled, one colour per part), `<letter>-plate.png` (print plate) and `<letter>-asm2.png` (assembly from behind).

```text
You are a blind judge in a comparison of 3D CAD results. For each of 5 models there are 10 anonymous candidates (letters A-J), each made by an unknown tool. Rate each candidate only from its images.

Inputs:
- Specification of what each model should be: <WORK>/round2/specs.md - read the sections for models 11 to 15 only.
- Images: <WORK>/round2/eval/blind/<model>/<letter>-asm.png (assembled parts, each part its own colour) and <letter>-plate.png (all parts laid out on the print plate, single colour). Models: 11-gridfinity, 12-gehaeuse, 13-schraubstock, 14-kugelgelenk, 15-malteserkreuz. A third view <letter>-asm2.png (assembly from behind) exists; open it only when the first two images leave a real doubt.
- All images use the same camera, colours and renderer, so differences come from the geometry.

Strict rules: Do NOT open, list or read any other file or folder - in particular not blind/key.json, not the runs/ folder, not other eval files. Use only the Read tool on the files named above (and ls on the blind/<model>/ folders if needed). No Bash beyond ls.

Score each candidate on two scales, 1-5:
- form: how faithfully the shape and features match the spec (all required parts and features present, correct proportions, plausible assembly, nothing obviously wrong or missing, parts not colliding visibly).
- detail: quality of execution as a printable mechanical part (clean geometry, sensible detail such as threads/teeth/chamfers, no artefacts, no broken or crude surfaces, sensible print layout).
Use the whole scale; compare the 10 candidates of a model against each other. Work model by model: look at all 10 candidates of a model before scoring it.

Write the result with the Write tool to <WORK>/round2/eval/judge_blind_11-15.json as
{"<model>": {"A": {"form": n, "detail": n, "note": "max 20 words"}, ...}, ...}
Rewrite the file after each model so nothing is lost. Final message: per model the best and worst letters with one line why.
```

The second judge got the same prompt for models 16-20 (`judge_blind_16-20.json`). `../harness/round2/judge_merge.py` unblinds both files into `judge.json`.

## Round 3: one judge, 4 candidates per prompt

Images: one contact sheet per candidate, `eval/blind/<prompt>/<letter>.jpg`, made from the three renders of `../harness/round3/render_run.sh` (see `../reproduce.md`).

```text
You are a blind judge in a test of 3D designs. Five user requests (prompts) were each carried out four times by different designers; the results are called A, B, C, D (shuffled anew per prompt; the letters say nothing about origin).

Read: <WORK>/round3/prompts.md (the user's requests; printer Bambu A1, PLA, no supports).
Images: <WORK>/round3/eval/blind/<prompt>/<A|B|C|D>.jpg. Each image shows three uniform renders side by side: on the left the print plate (all parts in print orientation), in the middle and on the right the parts in their position of use (each part its own colour), from front-right and from back-left. For single parts, middle and right show the part in its position of use (e.g. cable holder: the desk top would lie in the C opening).

Open ONLY these files. Do not read other files or folders (especially not eval/blind_key.json, runs/, logs) and use no tools other than Read.

Rate each of the 20 results on three scales from 1 to 5 (whole or half points):
- wish: does it meet the user's request (all named requirements, the objects visibly fit)?
- useful: thought through and practically usable (handling, stability, hold, printability without supports, material use)?
- look: appearance and care (clean edges, proportions; prompt 25 explicitly asks for "something special")?
Compare deliberately within a prompt and use the scale when there are differences; equal quality may get equal marks.

At the end answer only with a JSON object (no text after it):
{"21-kabelhalter": {"A": {"wish": x, "useful": x, "look": x, "note": "1 sentence"}, "B": {...}, "C": {...}, "D": {...}}, "22-gewuerzeinsatz": {...}, "23-saugeradapter": {...}, "24-sd-dose": {...}, "25-pflanztopf": {...}}
```
