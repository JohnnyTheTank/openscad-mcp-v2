# Rules for the build agents, round 2 (the same for every server)

Translated from the German original.

1. First read the specification completely. Build the models assigned to you in order, exactly to the specification.
2. Model ONLY with the tools of your assigned MCP server. Load only this server's tools with ToolSearch. Not allowed: other CAD or modelling servers, slicer, printer or download tools (MakerWorld, Printables and so on), your own Python or OpenSCAD scripts outside the server.
   Also allowed: Bash only for `date`, `mkdir`, `cp`, `ls` (only in your own RUN folder and your server's output folder); Read for your own renders and files; Write only for source and log files in your own RUN folder.
3. Read your server's instructions first (guidelines, skill references, examples); that is part of fair use.
4. Do NOT look into folders under the test folder other than your own RUN folder and the specification. Do not open designs, files or state of other runs or servers (not through your server's list functions either).
5. Budget: at most about 35 server tool calls per model. If the model is not finished by then, deliver the best state (status `partial`, with everything already exported) or give up (status `failed`) and move to the next model.
6. Check your result with your server's means (renders, measurements, analysis, collision check) and fix visible faults within the budget. Check the assembled position for interpenetration in particular.
7. Output per model in RUN/<nn-model>/:
   - the part STLs `<part>.stl`, the print plate `plate.stl` and the assembled parts `asm_<part>.stl` per the specification, in millimetres.
   - the source the model is made from (code, script or command list), e.g. `source.scad`.
   - optionally a render from the server as `render.png`.
8. Keep RUN/log.json: a JSON array with one object per model:
   {"model": "11-gridfinity", "status": "ok|partial|failed", "started": "<ISO time via date>", "finished": "<ISO time>",
    "server_tool_calls": <number of server calls for this model>, "errors": <number of failed calls>, "iterations": <number of correction rounds>,
    "files": ["plate.stl", ...], "assumptions": "...", "problems": "...", "self_assessment": "..."}
   Rewrite log.json after every model so nothing is lost. If log.json exists already (an earlier part of the same run), append your entries.
9. Log honestly: do not gloss over anything, name failures and deviations from the specification.
10. At the end: a short summary (status per model, biggest weaknesses of the server, strengths) as the last message.

Each run was split into two agents (models 11-15, then 16-20); the second started fresh without seeing the first one's work.
