/** Library notes, built from what is actually installed. Snippets are checked against the libraries. */
import type { LibraryInfo } from "../openscad/info.js";

const NOTES: Record<string, string> = {
  BOSL2: `## BOSL2

\`include <BOSL2/std.scad>\` — rounded and chamfered shapes, anchors, attachments, distributors. Use it when a part needs rounded edges, screw holes or threads; plain OpenSCAD is enough for simple blocks. It adds about half a second per run.

\`\`\`scad
include <BOSL2/std.scad>
include <BOSL2/screws.scad>

diff()
cuboid([60, 30, 6], rounding = 3, edges = "Z", anchor = BOTTOM) {
  // two countersunk M4 holes from the top face
  xcopies(40) attach(TOP) screw_hole("M4", length = 6, head = "flat", anchor = TOP, $tag = "remove");
  // a tube standing on the top face
  position(TOP) tube(od = 20, id = 14, h = 12, anchor = BOTTOM);
}
\`\`\`

- Shapes: \`cuboid(size, rounding = …, chamfer = …, edges = "Z")\`, \`cyl(d = …, h = …, chamfer = …, rounding = …)\`, \`tube(od = …, id = …, h = …)\`, \`prismoid(size1, size2, h)\`.
- Shapes are centred by default; \`anchor = BOTTOM\` puts them on z = 0. Directions: \`TOP BOTTOM LEFT RIGHT FRONT BACK\` (FRONT is −Y), combinable as \`TOP + LEFT\`.
- Children of a shape are placed with \`position(TOP)\` or \`attach(TOP)\`.
- Subtract with \`diff()\` and \`$tag = "remove"\` (or \`tag("remove")\`) on the cutting children.
- Copies: \`xcopies(spacing, n)\`, \`ycopies\`, \`grid_copies(spacing, n)\`, \`zrot_copies(n = 6, r = 30)\`, \`mirror_copy(LEFT)\`.
- Screws (\`include <BOSL2/screws.scad>\`): \`screw_hole("M4", length = …, head = "flat" | "socket" | "none", counterbore = …)\`, \`nut_trap_inline(length, "M4")\`.
- Threads (\`include <BOSL2/threading.scad>\`): \`threaded_rod(d = 10, l = 20, pitch = 1.5)\`, \`threaded_nut(nutwidth = 16, id = 10, h = 8, pitch = 1.5)\`.
- Rounded profiles (\`include <BOSL2/rounding.scad>\`): \`offset_sweep(path, height, top = os_circle(r = 2))\`, \`rounded_prism(bottom, top, height, joint_top = …)\`. \`offset_sweep\` wants a simple path with few points (\`rect()\`, \`round_corners()\`). On a profile built with region \`union()\`/\`difference()\`/\`offset()\` and \`$fn = 128\` it produced self-intersecting faces and a full render over 60 s; use \`rounded_extrude\` from the reference for such profiles.`,
  NopSCADlib: `## NopSCADlib

\`include <NopSCADlib/lib.scad>\` — a catalogue of real parts ("vitamins": screws, nuts, bearings, electronics) with their dimensions. Use it to look sizes up and to show a mock-up of the part that is held; the vitamins themselves are not printed and must not be in the exported model. Its own files emit deprecation warnings that can be ignored.

\`\`\`scad
include <NopSCADlib/lib.scad>
hole_d = 2 * screw_clearance_radius(M4_cs_cap_screw);  // 4.4
head_d = 2 * screw_head_radius(M4_cs_cap_screw);       // 8
nut_af = 2 * nut_flat_radius(M4_nut);                  // 7.0
if ($preview) %translate([0, 0, 6]) screw(M4_cs_cap_screw, 16); // mock-up only
\`\`\``,
  MCAD: `## MCAD

Older library shipped with OpenSCAD, one file per topic: \`use <MCAD/involute_gears.scad>\` (gears), \`use <MCAD/boxes.scad>\` (\`roundedCube(size, r, sidesonly, center)\`), \`use <MCAD/nuts_and_bolts.scad>\`, \`use <MCAD/regular_shapes.scad>\`. Prefer BOSL2 when it is installed.`,
};

export function libraryGuidelines(libraries: LibraryInfo[], userLibraryPath?: string): string {
  const out: string[] = ["# Installed OpenSCAD libraries"];
  if (libraries.length === 0) {
    out.push(
      "No libraries are installed. Write plain OpenSCAD; the reference has modules for rounded boxes, rounded extrusions, chamfers and countersunk holes.",
    );
  } else {
    out.push(
      "Use only these. A missing include or library is reported as an error.",
      libraries.map((l) => `- ${l.name}${l.usage ? `: \`${l.usage}\`` : ""}`).join("\n"),
    );
    for (const l of libraries) {
      const note = NOTES[l.name];
      if (note) out.push(note);
    }
  }
  if (userLibraryPath) out.push(`More libraries can be installed into \`${userLibraryPath}\`.`);
  return out.join("\n\n");
}
