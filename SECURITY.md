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
  (`OPENSCAD_MCP_WORKSPACE`), for example through design names, version numbers or export names,
  except the `.scad` files linked with `link_file` and the folders `find_scad_files` lists.
- Starting OpenSCAD: command injection through tool arguments or parameter overrides.
- Version history: a tool call that overwrites or deletes a saved version.
- Learnings: text that reaches the guidelines through this server without a `record_learning` call,
  or a tool call that removes a learning from the file instead of marking it as forgotten.
- OpenSCAD's settings: changes other than "Automatic Reload and Preview", or changes to it although
  `OPENSCAD_MCP_MANAGE_GUI_PREFS=false`.

Out of scope:

- Vulnerabilities in OpenSCAD itself — report them to [OpenSCAD](https://github.com/openscad/openscad).
- What SCAD code can do inside OpenSCAD. The code runs in OpenSCAD with your user's rights, and
  `include`, `use`, `import` and `surface` can read files elsewhere on your disk: a file OpenSCAD
  can parse can be printed with `echo`, a mesh or image shows up in the rendered pictures. The
  server never enables OpenSCAD's experimental features (`--enable`), so `import()` cannot read
  JSON. Results name the files a design reads from outside its folder (absolute and home paths,
  and for workspace designs relative paths that leave the folder); paths built at run time are
  not found.
- Prints started by a printer MCP server. This server only writes the file.
- Denial of service through long renders. Timeouts limit each call
  (`OPENSCAD_MCP_PREVIEW_TIMEOUT_MS`, `OPENSCAD_MCP_RENDER_TIMEOUT_MS`).

## Security model

- **Local only** — the server speaks MCP over stdio to the client that started it. It opens no
  network port and sends nothing over the network.
- **No shell** — OpenSCAD is started with an argument array, never through a shell. Parameter
  overrides are typed values (numbers, strings, booleans, vectors), never raw expressions.
- **Workspace paths** — design names become slugs, and every path is checked to stay inside the
  workspace. The one exception are linked files: `link_file` accepts only an existing regular file
  ending in `.scad` (at most 1 MB) outside the workspace, and the server then writes into that file
  only. Its path is kept in the design's `design.json`; whoever can write the workspace can point a
  design at another `.scad` file. `find_scad_files` reads folder listings (names, sizes, times),
  never file contents.
- **What the server reads** — a design's file is read only when it is a regular file of at most
  1 MB. A workspace design's file must really lie in the workspace (a symlink pointing out is
  refused), and a linked design's file must really be a `.scad` file. So a workspace that someone
  else could change cannot hand a key or a config file to the model through `get_design`.
- **Writing files** — files are written to a temporary file with a random name, created
  exclusively, and then renamed: a symlink placed next to a linked file in a shared folder is not
  followed. Files whose name starts with `-` cannot be linked, because OpenSCAD would read the name
  as an option.
- **Limits** — at most 3 OpenSCAD processes at once, a timeout per run, 2 MB of console output, 30
  errors and warnings shown, 20 parts per `export_design` with `parts: true`, 256 MB of mesh for
  `measure_design`.
- **Workspace** — the workspace is created with your default permissions (usually readable by other
  users of the computer). Do not share or sync it with people you do not trust: whoever can write
  there can point designs at other `.scad` files and add learnings.
- **Append-only history** — every saved state is a new version; restoring adds one. A `.scad` file
  you edited by hand is saved as a version before the server writes again.
- **Prompt injection** — designs, comments in SCAD code and files from others can contain text aimed
  at the AI. Echo output and the code of linked files are marked as data in the results. Learnings are returned with the guidelines, so a learning recorded from such text would
  reach every later conversation. The server cannot check where a sentence came from. It limits the
  damage: a learning is one line of at most 300 characters, the guidelines tell the model to ignore
  a learning that is about anything other than designing parts and to report it, lines quoted from
  a changed file are marked as data, and `list_learnings` / `forget_learning` show learnings and
  switch them off. `.openscad-mcp/learnings.json` is a plain file in the workspace: whoever can
  write there can add learnings. The server's instructions tell the model never to start a print without your go-ahead in the
  conversation; keep your client's tool approval on for printer tools.
