# Rules for the build agents (identical for every server)

Translated from the German original.

1. Read the specification in full first. Build all 10 models in order (01 to 10), exactly to specification.
2. Model ONLY with the tools of your assigned MCP server. Load only this server's tools. Forbidden: other CAD or modelling servers, slicer, printer or download tools (MakerWorld, Printables and so on), own Python or OpenSCAD scripts outside the server.
   Also allowed: Bash only for `date`, `mkdir`, `cp`, `ls`; Read for your own renders and files; Write only for source and log files in your own run folder.
3. Read your server's instructions first (guidelines, skill references, examples). That is part of fair use.
4. Do NOT look into any run folder other than your own.
5. Budget: at most about 20 tool calls to the server per model. If the model is not finished by then, deliver the best state (status `partial`) or stop (status `failed`) and go on to the next model.
6. Check your result with your server's means (renders, measurements, analysis) and fix visible errors within the budget.
7. Output per model in RUN/<nn-model>/:
   - `plate.stl` (print plate; for multi-part models also each part STL with the name from the specification), in millimetres, in print orientation on z = 0.
   - the source the model is made from (code, script or command list), for example `source.scad`.
   - optionally a render from the server as `render.png`.
8. Keep RUN/log.json: a JSON array with one object per model:
   {"model", "status": "ok|partial|failed", "started", "finished", "server_tool_calls", "errors" (failed calls), "iterations" (correction rounds), "files", "assumptions", "problems", "self_assessment"}.
   Rewrite log.json after every model.
9. Log honestly: do not gloss over anything, name failures and deviations from the specification.
10. At the end: a short summary (status per model, biggest weaknesses of the server, strengths) as the last message.
