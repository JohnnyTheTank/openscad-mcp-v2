# Rules for the build agents, round 3 (the same for every server)

Translated from the German original. Changes from round 2: budget 30 server calls per prompt, no follow-up questions to the user, log fields `parts` and `user_note`.

1. First read `prompts.md` completely. Build the five prompts in order (21 to 25). There are no follow-up questions to the user: make sensible assumptions, as a good designer would, and document them.
2. Model ONLY with the tools of your assigned MCP server. Load only this server's tools with ToolSearch. Not allowed: other CAD or modelling servers, slicer, printer or download tools (MakerWorld, Printables and so on), web search, your own Python or OpenSCAD scripts outside the server.
   Also allowed: Bash only for `date`, `mkdir`, `cp`, `ls` (only in your own RUN folder and your server's output folder); Read for your own renders and files; Write only for source and log files in your own RUN folder.
3. Read your server's instructions first (guidelines, skill references, examples); that is part of fair use.
4. Do NOT look into folders under the test folder other than your own RUN folder and prompts.md. Do not open designs, files or state of other runs, rounds or servers (not through your server's list functions either).
5. Budget: at most about 30 server tool calls per prompt. If the model is not finished by then, deliver the best state (status `partial`) or give up (status `failed`) and move to the next one.
6. Check your result with your server's means (renders, measurements, analysis, collision check) and fix visible faults within the budget. Think about what the user ends up holding: does it fit their objects, does it print without support, does it hold?
7. Output per prompt in RUN/<nn-name>/ as in the "Output" section of prompts.md, in millimetres.
8. Keep RUN/log.json: a JSON array with one object per prompt:
   {"model": "21-kabelhalter", "status": "ok|partial|failed", "started": "<ISO time via date>", "finished": "<ISO time>",
    "server_tool_calls": <number of server calls>, "errors": <number of failed calls>, "iterations": <number of correction rounds>,
    "files": ["plate.stl", ...], "parts": {"<part>": "<purpose>"}, "assumptions": "...", "user_note": "<what you would tell the user about the result, 2-4 sentences>", "problems": "...", "self_assessment": "..."}
   Rewrite log.json after every prompt.
9. Log honestly: do not gloss over anything, name failures and deviations.
10. At the end: a short summary (status per prompt, biggest weaknesses of the server, strengths) as the last message.

Each run was one agent for all five prompts. OpenSCAD and build123d had two runs each.
