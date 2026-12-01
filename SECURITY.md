# Security policy

## Reporting a vulnerability

Please report security issues **privately** through GitHub:
[Report a vulnerability](https://github.com/JohnnyTheTank/openscad-mcp-v2/security/advisories/new)
(Security tab → *Report a vulnerability*). Do not open a public issue for them.

Include what you found, how to reproduce it and what an attacker could do with it. You will get an
answer within a few days. Fixes are released as soon as they are ready, then disclosed in a
security advisory; you are credited unless you prefer not to be.

## Supported versions

Only the latest version on `main` receives security fixes.

## Scope

In scope:

- Paths: anything that makes the server read, write or delete files outside the design workspace
  (`OPENSCAD_MCP_WORKSPACE`), for example through design names, version numbers or export names.
- Starting OpenSCAD: command injection through tool arguments or parameter overrides.
- Version history: a tool call that overwrites or deletes a saved version.
- OpenSCAD's settings: changes other than "Automatic Reload and Preview", or changes to it although
  `OPENSCAD_MCP_MANAGE_GUI_PREFS=false`.

Out of scope:

- Vulnerabilities in OpenSCAD itself — report them to [OpenSCAD](https://github.com/openscad/openscad).
- What SCAD code can do inside OpenSCAD. The code runs in OpenSCAD with your user's rights, and
  `include`, `use`, `import` and `surface` can read files elsewhere on your disk.
- Prints started by a printer MCP server. This server only writes the file.
- Denial of service through long renders. Timeouts limit each call
  (`OPENSCAD_MCP_PREVIEW_TIMEOUT_MS`, `OPENSCAD_MCP_RENDER_TIMEOUT_MS`).

## Security model

- **Local only** — the server speaks MCP over stdio to the client that started it. It opens no
  network port and sends nothing over the network.
- **No shell** — OpenSCAD is started with an argument array, never through a shell. Parameter
  overrides are typed values (numbers, strings, booleans, vectors), never raw expressions.
- **Workspace paths** — design names become slugs, and every path is checked to stay inside the
  workspace.
- **Append-only history** — every saved state is a new version; restoring adds one. A `.scad` file
  you edited by hand is saved as a version before the server writes again.
- **Prompt injection** — designs, comments in SCAD code and files from others can contain text aimed
  at the AI. The server's instructions tell the model never to start a print without your go-ahead
  in the conversation; keep your client's tool approval on for printer tools.
