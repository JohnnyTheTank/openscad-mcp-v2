# Contributing

Thanks for helping! Bug reports, printer profiles, parts you built and pull requests are all welcome.

## Report something

- **Questions, setup help, ideas**: [Discussions](https://github.com/JohnnyTheTank/openscad-mcp-v2/discussions).
- **Bugs**: open an issue with the output of `npx -y openscad-mcp-v2 --check`, your client and your OS (the form asks for them).
- **A part you made**: the "Show your part" issue form. Good ones go into the README, credited to you.
- **Security issues**: privately, see [SECURITY.md](SECURITY.md).

## Set up a checkout

You need Node.js 22 or newer and an OpenSCAD development snapshot (see the [README](README.md#1-install-openscad-the-development-snapshot-not-202101)).

```bash
git clone https://github.com/JohnnyTheTank/openscad-mcp-v2.git
cd openscad-mcp-v2
npm install
npm run build
```

Point your MCP client at `node /absolute/path/to/openscad-mcp-v2/dist/index.js`, or call one tool directly with the real OpenSCAD:

```bash
npx tsx scripts/call.ts --list
npx tsx scripts/call.ts render_views '{"name":"x"}' --images /tmp/out
```

## Before a pull request

```bash
npm run lint
npm run typecheck
npm test
```

`npm test` replaces OpenSCAD with a fake; the smoke test (`test/integration/smoke.test.ts`) runs against your installed OpenSCAD when there is one, and in CI on Linux.

The rules the code follows are in [CLAUDE.md](CLAUDE.md): it is written for coding agents but is the best map of the project for people too. The most important ones:

- Tool descriptions state facts and start with "OpenSCAD:"; workflow advice belongs in `INSTRUCTIONS` in `src/server.ts`.
- OpenSCAD's exit code is not the truth: check its CLI behaviour against the installed version, not from memory.
- After changing rendering, look at the images.
- New tools, environment variables and printer profiles go into the README (and `.env.example`, `server.json`, `manifest.json` where they apply).

Changes to the guidance the model reads (instructions, guidelines, tool descriptions) are measured with the benchmark in `bench/`. It runs Claude for a long time and uses quota, so mention such a change in the pull request and we run it together.

## Good first contributions

- **Printer profiles**: add your printer to `BUILT_IN_PRINTERS` in `src/printers.ts` (id, name, build volume in mm), with a test and a line in the README.
- **The OpenSCAD window on Linux and Windows**: `open_in_openscad` is implemented there but not verified. A report of what happens on your machine already helps.
- **Examples**: a part with its prompt, its `.scad` file in `docs/examples/` and a render in `docs/images/`.
