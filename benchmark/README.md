# Benchmark: openscad-mcp-v2 against other CAD MCP servers

Five MCP servers for 3D modelling, compared in three rounds on 5 and 6 December 2026:

| Round | Tasks | Servers | Runs | Results |
|---|---|---|---|---|
| 1 | 10 parts with full specifications, from a calibration cube to a PCB enclosure with snap lid | 5 | 1 | 50 |
| 2 | 10 mechanical assemblies: gears, bearing, vise, Geneva drive, print-in-place parts | 5 | 2 | 100 |
| 3 | 5 everyday requests with incomplete dimensions and hidden fit checks | 2 | 2 | 20 |

An LLM agent built every task with one server's tools only. Scripts measured the meshes, a slicer checked printability for a Bambu Lab A1, and a blind judge rated uniform renders. Nothing was printed.

## Result

| Server | Round 1 | Round 2 | Round 3 |
|---|---|---|---|
| **openscad-mcp-v2 1.3.0** | **966.6** / 1000 (1st) | **911.0** / 1000 (1st) | **448.4** / 500 (1st) |
| build123d (`cad_run` of bambu-printer-mcp) | 938.5 (2nd) | 877.2 (2nd) | 434.9 (2nd) |
| Blender 5.3 (MCP add-on) | 898.0 (4th) | 862.0 (3rd) | - |
| SolidCraft 0.55 | 917.1 (3rd) | 841.5 (4th) | - |
| forma-3d | 892.2 (5th) | 840.7 (5th) | - |

No server had real trouble with dimensions or fits. openscad-mcp-v2 leads through:
- short agent time
- few failed calls
- full parametrics
- the most consistent runs (two runs 0.3 and 0.1 points apart)

build123d gets slightly better marks from the blind judge in rounds 1 and 3 and needs about twice the agent time.

## Files

| Path | Content |
|---|---|
| [`learnings.md`](learnings.md) | what the rounds show: what separates the servers, what to keep and improve in this server (ranked, with evidence), notes on the other servers and on the benchmark itself |
| [`results.md`](results.md) | all scores: ranking, criteria, every model, agent effort per run |
| [`method.md`](method.md) | setup, servers and versions, rules, scoring per round, measurement corrections |
| [`reproduce.md`](reproduce.md) | step-by-step guide to run the benchmark again and compare a new server version |
| [`tasks/`](tasks) | the specs, everyday prompts, hidden checks and agent rules of each round (translated from German) |
| [`prompts/`](prompts) | the build-agent and blind-judge prompts (translated where the originals were German) |
| [`harness/`](harness) | the measuring and scoring scripts (Python, trimesh and manifold3d) and the render scripts (OpenSCAD) |
| [`data/`](data) | final scores per round and the mapping of model ids |

This benchmark compares servers. The `bench/` folder at the repository root is a separate tool: it measures changes to this server's own guidance against a baseline.
