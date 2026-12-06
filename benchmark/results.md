# Results

All numbers come from `data/roundN-scores.json`, which the harness scripts wrote (`harness/roundN/score.py`). Model ids are English here; `data/model-ids.json` maps them to the ids the harness uses.

## Round 1: 10 parts, 5 servers, 1 run

| Rank | Server | Total (max 1000) | Dimensions (300) | Printability (250) | Judge (250) | Efficiency (100) | Parametrics (100) |
|---|---|---|---|---|---|---|---|
| 1 | OpenSCAD | **966.6** | 300.0 | 241.7 | 240.0 | 84.9 | 100.0 |
| 2 | build123d | **938.5** | 300.0 | 231.5 | 242.5 | 74.5 | 90.0 |
| 3 | SolidCraft | **917.1** | 298.0 | 219.6 | 222.5 | 77.1 | 100.0 |
| 4 | Blender | **898.0** | 300.0 | 230.0 | 222.5 | 95.5 | 50.0 |
| 5 | forma | **892.2** | 297.0 | 237.7 | 195.0 | 92.5 | 70.0 |

Points per model (max 100; best in bold):

| Model | OpenSCAD | build123d | SolidCraft | Blender | forma |
|---|---|---|---|---|---|
| 01-calibration-cube | **98.57** | 92.40 | 91.98 | 90.70 | 87.61 |
| 02-cable-clip | **98.79** | 93.95 | 95.66 | 89.70 | 92.00 |
| 03-phone-stand | 92.12 | **92.77** | 85.38 | 91.02 | 89.50 |
| 04-stacking-box | **96.48** | 96.45 | 92.75 | 90.79 | 93.09 |
| 05-broom-holder | **93.61** | 93.05 | 92.94 | 84.53 | 87.00 |
| 06-screw-jar | **98.79** | 91.62 | 90.71 | 87.27 | 81.56 |
| 07-gear-train | 96.29 | **96.45** | 90.65 | 92.20 | 94.50 |
| 08-hinge | **94.79** | 91.98 | 88.72 | 85.31 | 87.93 |
| 09-twist-vase | **98.79** | 93.95 | 95.66 | 94.70 | 86.00 |
| 10-pcb-enclosure | **98.33** | 95.91 | 92.69 | 91.79 | 93.00 |

Agent effort (one run):

| Server | Agent time | Tokens | Tool uses (all tools) |
|---|---|---|---|
| OpenSCAD | 13 min 45 s | 259,341 | 79 |
| build123d | 21 min 27 s | 319,018 | 78 |
| SolidCraft | 15 min 13 s | 313,927 | 110 |
| Blender | 13 min 09 s | 191,032 | 64 |
| forma | 11 min 54 s | 189,946 | 116 |

## Round 2: 10 mechanical assemblies, 5 servers, 2 runs

| Rank | Server | Total (max 1000) | Run 1 | Run 2 | Spread | Dimensions (250) | Function (150) | Printability (200) | Judge (200) | Efficiency (100) | Parametrics (100) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | OpenSCAD | **911.0** | 910.8 | 911.1 | 0.3 | 250.0 | 150.0 | 162.2 | 165.0 | 83.7 | 100.0 |
| 2 | build123d | **877.2** | 875.3 | 879.1 | 3.8 | 250.0 | 150.0 | 160.1 | 160.0 | 67.2 | 90.0 |
| 3 | Blender | **862.0** | 857.0 | 867.0 | 10.0 | 246.4 | 150.0 | 160.4 | 165.0 | 80.3 | 60.0 |
| 4 | SolidCraft | **841.5** | 828.6 | 854.3 | 25.7 | 248.4 | 149.2 | 159.8 | 153.0 | 71.0 | 60.0 |
| 5 | forma | **840.7** | 834.2 | 847.2 | 13.0 | 250.0 | 150.0 | 167.5 | 155.0 | 68.1 | 50.0 |

Points per model (max 100, mean of the two runs; best in bold):

| Model | OpenSCAD | build123d | Blender | SolidCraft | forma |
|---|---|---|---|---|---|
| 11-gridfinity | **89.46** | 87.72 | 83.15 | 85.23 | 86.06 |
| 12-enclosure | **89.07** | 82.56 | 81.78 | 85.72 | 79.78 |
| 13-vise | **94.46** | 90.90 | 87.05 | 88.46 | 81.85 |
| 14-ball-joint | **95.68** | 91.90 | 84.82 | 90.45 | 91.67 |
| 15-geneva-drive | 90.90 | **92.91** | 88.56 | 86.38 | 82.42 |
| 16-planetary-gear | 77.35 | **82.90** | 79.74 | 72.41 | 74.33 |
| 17-worm-gear | **98.52** | 80.31 | 84.23 | 85.64 | 82.50 |
| 18-roller-bearing | **95.52** | 86.94 | 90.47 | 78.56 | 85.99 |
| 19-energy-chain | 89.47 | **90.94** | 90.92 | 86.02 | 87.84 |
| 20-radial-fan | 90.52 | 90.12 | **91.29** | 82.62 | 88.24 |

Agent effort per run:

| Run | Agent time | Tokens | Tool uses (all tools) |
|---|---|---|---|
| openscad-r1 | 37 min 56 s | 587,251 | 137 |
| openscad-r2 | 32 min 08 s | 548,325 | 148 |
| build123d-r1 | 83 min 34 s | 588,033 | 217 |
| build123d-r2 | 69 min 22 s | 331,064 | 180 |
| blender-r1 | 37 min 12 s | 441,069 | 124 |
| blender-r2 | 43 min 25 s | 484,505 | 121 |
| solidcraft-r1 | 38 min 50 s | 621,425 | 133 |
| solidcraft-r2 | 37 min 04 s | 631,028 | 141 |
| forma-r1 | 39 min 32 s | 479,127 | 220 |
| forma-r2 | 35 min 31 s | 440,610 | 234 |

build123d run 2, part A, was interrupted by an API limit and resumed; its time is the active time the tool reported, and its token count looks low.

## Round 3: 5 everyday prompts, 2 servers, 2 runs

| Rank | Server | Total (max 500) | Run 1 | Run 2 | Spread | Fit (125) | Function (50) | Printability (100) | Judge (150) | Efficiency (50) | Parametrics (25) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | OpenSCAD | **448.4** | 448.4 | 448.5 | 0.1 | 120.0 | 50.0 | 91.8 | 122.5 | 42.9 | 21.2 |
| 2 | build123d | **434.9** | 437.4 | 432.4 | 5.0 | 120.0 | 50.0 | 83.7 | 126.5 | 33.4 | 21.2 |

Points per model (max 100, mean of the two runs; best in bold):

| Model | OpenSCAD | build123d |
|---|---|---|
| 21-cable-holder | 82.53 | **85.74** |
| 22-spice-insert | **88.29** | 87.84 |
| 23-vacuum-adapter | **89.96** | 84.44 |
| 24-sd-box | **93.38** | 86.10 |
| 25-planter | **94.27** | 90.77 |

Agent effort per run:

| Run | Agent time | Tokens | Tool uses (all tools) |
|---|---|---|---|
| openscad-r1 | 10 min 03 s | 199,895 | 53 |
| openscad-r2 | 11 min 47 s | 224,748 | 71 |
| build123d-r1 | 20 min 10 s | 266,722 | 56 |
| build123d-r2 | 24 min 38 s | 343,486 | 98 |

## OpenSCAD against build123d, model by model

The two servers that ran in all three rounds. OpenSCAD scored higher on 19 of 25 tasks (round 1: 8 of 10, round 2: 7 of 10, round 3: 4 of 5). build123d scored higher on the phone stand, gear train, Geneva drive, planetary gear, energy chain and cable holder.
