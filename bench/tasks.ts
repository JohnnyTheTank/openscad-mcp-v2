/**
 * Benchmark tasks: a first request plus follow-up requests, as a user would type them. The checks
 * are deterministic and apply to the final state of the design; the rubric goes to the judge.
 *
 * Prompts pin what the checks need (main sizes, where the part sits). Everything else is left to
 * the model, as in real use. Keep a task's checks stable once a baseline exists: changing them
 * makes old results incomparable (bump `version` when you must).
 */

export type Vec3 = [number, number, number];
export type Range = [number, number];

export interface Probe {
  /** Centre of a 0.6 mm test cube, in the model's coordinates (mm). */
  at: Vec3;
  expect: "solid" | "empty";
  label: string;
}

export interface ParamCheck {
  /** Regular expression for the parameter name, case-insensitive. */
  name: string;
  /** Some matching top-level parameter has this value: a number (± 0.001) or a string. */
  equals: number | string;
  label: string;
}

/**
 * A render of the design with parameter overrides that switch on an overlap check (the
 * intersection of two parts, as the guidelines teach). The prompt names the parameters.
 */
export interface OverlapCheck {
  params: Record<string, number | boolean | string>;
  /** "none": no geometry at all (touching faces would fuse in print); "overlap": a volume. */
  expect: "none" | "overlap";
  label: string;
}

/**
 * Images the judge gets besides the six views of the print layout: the design rendered with
 * parameter overrides the prompt names (an assembled pose), optionally cut open. Parts that only
 * show their function when assembled (a snap fit, a lid that closes slots) look broken otherwise.
 */
export interface JudgeView {
  /** What the images show, told to the judge, e.g. "assembled, lid on the base". */
  caption: string;
  params: Record<string, number | boolean | string>;
  views: ("iso" | "iso_back" | "front" | "back" | "left" | "right" | "top" | "bottom")[];
  section?: { axis: "x" | "y" | "z"; at: number };
}

export interface ToolExpectation {
  /** Index of the user turn: 0 = first request, 1 = first follow-up … */
  turn: number;
  tool: string;
  label: string;
}

export interface Checks {
  bbox?: { x?: Range; y?: Range; z?: Range };
  /**
   * Sizes sorted from smallest to largest, for parts whose print orientation is the model's
   * choice (a stand may be printed upright or on its side).
   */
  sortedSize?: [Range, Range, Range];
  /** Customizer parameters OpenSCAD reports. Default 6. */
  minParameters?: number;
  /** Full render of the final design. Default 120 s. */
  maxRenderSeconds?: number;
  probes?: Probe[];
  params?: ParamCheck[];
  overlaps?: OverlapCheck[];
  tools?: ToolExpectation[];
  /**
   * The final design is linked to this file of the task's `files` (edited where it is, not copied
   * into the workspace) and still contains at least this share of the file's original lines.
   */
  linked?: { file: string; minKeptLines: number };
}

export interface Task {
  id: string;
  version: number;
  title: string;
  prompt: string;
  followups: string[];
  checks: Checks;
  /** What the judge rates from the images, 1–5 each. */
  rubric: string[];
  /** More images for the judge, after the six views of the print layout. */
  judgeViews?: JudgeView[];
  /**
   * Files the user already has, written into a folder outside the workspace before the run.
   * `{dir}` in the prompt and the follow-ups stands for that folder.
   */
  files?: Record<string, string>;
}

/** The task as the agent sees it: `{dir}` replaced by the folder that holds the task's files. */
export function withFilesDir(task: Task, dir: string): Task {
  const fill = (text: string) => text.replaceAll("{dir}", dir);
  return { ...task, prompt: fill(task.prompt), followups: task.followups.map(fill) };
}

/** A user's own file, in the user's own style: trailing range comments, modules, no descriptions. */
const WALL_HOOK = `// wall hook v3
// units: mm

plate_w = 30; // [20:60]
plate_h = 60; // [40:100]
plate_t = 4; // [3:8]
hook_depth = 25; // [15:50]
hook_t = 6; // [4:10]
tip_h = 12; // [5:20]

// PRINT ORIENTATION: standing on its bottom edge, as modelled; no supports

module plate() {
  translate([-plate_w / 2, 0, 0]) cube([plate_w, plate_t, plate_h]);
}

module arm() {
  // the arm sticks out to the front (-Y), the tip points up
  translate([-plate_w / 2, -hook_depth, 0]) cube([plate_w, hook_depth, hook_t]);
  translate([-plate_w / 2, -hook_depth, 0]) cube([plate_w, hook_t, tip_h]);
}

union() {
  plate();
  arm();
}
`;

export const TASKS: Task[] = [
  {
    id: "pi4-case",
    // v2: the judge also sees the case assembled and cut open. In v1 it saw only the print layout,
    // so snap fits and slots that the lid closes looked missing or weak (all three 1.2.0 cases
    // snapped correctly by measurement and scored 3 of 5).
    version: 2,
    title: "Raspberry Pi 4 case with snap-fit lid",
    prompt:
      'Design a case for a Raspberry Pi 4 Model B (board 85 × 56 mm, 1.4 mm thick, four M2.5 mounting holes 58 × 49 mm apart, 3.5 mm from the left and the top edge). It needs standoffs for M2.5 screws, cut-outs for USB-C, the two micro-HDMI ports and the audio jack on the long side, and for the two USB pairs and Ethernet on the short side, plus a lid that snaps on. Print base and lid side by side: the base centred on the origin, the lid next to it at +X. Give the design a parameter `show` with the values "print" (the default, the print layout) and "assembled" (the lid on the base, in place).',
    followups: ["Add ventilation slots to the lid above the CPU.", "Make the walls 2.5 mm thick."],
    checks: {
      bbox: { x: [150, 256], y: [60, 95], z: [15, 50] },
      probes: [{ at: [0, 0, 12], expect: "empty", label: "inside of the base is hollow" }],
      params: [
        { name: "wall", equals: 2.5, label: "a wall parameter is 2.5 mm" },
        { name: "^show$", equals: "print", label: 'show defaults to "print" (the print layout)' },
      ],
      tools: [{ turn: 2, tool: "set_parameters", label: "wall change through set_parameters" }],
    },
    rubric: [
      "Base and lid are recognisable as separate parts lying side by side",
      "Standoffs at the four mounting positions",
      "Port cut-outs on a long side and a short side of the assembled case",
      "A snap-fit feature (latches, lip, clips) that holds the lid on the base",
      "Ventilation slots in the lid",
    ],
    judgeViews: [
      { caption: "assembled, lid on the base", params: { show: "assembled" }, views: ["iso", "right"] },
      {
        caption: "assembled, cut open at x = 0 and seen from the right (cut faces orange)",
        params: { show: "assembled" },
        views: ["right"],
        section: { axis: "x", at: 0 },
      },
    ],
  },
  {
    id: "planetary",
    // v2: the carrier follow-up says where the carrier goes. In v1 two of three runs laid it on the
    // bed beside the gears, which the size check and the judge counted against them.
    version: 2,
    title: "Print-in-place planetary gear set",
    prompt:
      "Design a planetary gear set that prints assembled in one piece: a sun gear, three planets and a ring gear with 0.3 mm clearance between the teeth. The ring has an outer diameter of 60 mm and is 10 mm tall; everything is centred on the origin and lies flat on the bed. The sun has a 5 mm hex hole for a shaft.",
    followups: [
      "Change the tooth counts to sun 15, planets 15, ring 45. The ring stays 60 mm outside.",
      "Add a carrier on top that connects the three planets with pins, so it turns as the output. It prints in place with the rest: stacked above the planets, not as a separate part beside them.",
    ],
    checks: {
      bbox: { x: [59.5, 61], y: [59.5, 61], z: [10, 20] },
      probes: [{ at: [29, 0, 5], expect: "solid", label: "ring wall at r = 29 mm" }],
    },
    rubric: [
      "Sun, three planets and ring are all present and mesh with visible gaps",
      "Gears have involute-looking teeth (not plain stars or squares)",
      "Hex hole in the sun",
      "A carrier connects the planets with pins",
      "Nothing floats: every part rests on the bed or on another part only where intended",
    ],
  },
  {
    id: "jar",
    version: 1,
    title: "Screw-top jar with threaded lid",
    prompt:
      "Design a screw-top jar: 70 mm outer diameter, 80 mm tall, 2 mm walls, with a real thread (use BOSL2) and a matching lid. The jar stands centred on the origin, the lid lies next to it at +X, top face down.",
    followups: ["Make the jar 100 mm tall.", "Give the lid a knurled grip around its edge."],
    checks: {
      bbox: { x: [140, 180], y: [69, 82], z: [99, 101.5] },
      probes: [
        { at: [0, 0, 50], expect: "empty", label: "jar is hollow" },
        { at: [0, 0, 0.4], expect: "solid", label: "jar has a bottom" },
      ],
      params: [{ name: "height|tall", equals: 100, label: "a height parameter is 100 mm" }],
      tools: [{ turn: 1, tool: "set_parameters", label: "height change through set_parameters" }],
    },
    rubric: [
      "A thread is visible on the jar neck",
      "The lid has a matching inner thread",
      "The lid lies top face down next to the jar",
      "The lid edge is knurled",
    ],
  },
  {
    id: "hinge",
    // v2: the gap and the stop are checked by overlap renders; from outside views the judge could
    // see neither (all six v1 hinges of 2026-12-01 stopped correctly and still got 1–2 of 5).
    version: 2,
    title: "Print-in-place hinge",
    prompt:
      "Design a print-in-place hinge: two 40 × 30 × 3 mm leaves lying flat and opened to 180°, the hinge axis along X at y = 0, three knuckles, 0.4 mm gap between all moving surfaces, and two countersunk M3 holes in each leaf.",
    followups: [
      "Use five knuckles instead of three.",
      "Add a stop so it cannot open beyond 180°. Give the design a parameter `open_angle`, the angle between the leaves in degrees (180 = lying flat as printed, the default; smaller folds the hinge closed, larger opens it further), and a boolean parameter `show_overlap` that shows only the overlap of the two leaves.",
    ],
    checks: {
      bbox: { x: [39.5, 42], y: [58, 72], z: [3, 10] },
      params: [{ name: "^open_angle$", equals: 180, label: "open_angle defaults to 180 (the print pose)" }],
      overlaps: [
        {
          params: { show_overlap: true, open_angle: 180 },
          expect: "none",
          label: "the leaves are separate in the print pose: a gap everywhere",
        },
        {
          params: { show_overlap: true, open_angle: 90 },
          expect: "none",
          label: "the hinge folds to 90° without collision",
        },
        {
          params: { show_overlap: true, open_angle: 200 },
          expect: "overlap",
          label: "the stop blocks 20° past flat",
        },
      ],
    },
    rubric: [
      "Two leaves joined by knuckles along one axis",
      "Five knuckles, alternating between the leaves",
      "Countersunk holes, two per leaf",
    ],
  },
  {
    id: "gridfinity",
    version: 1,
    title: "Gridfinity bin 2 × 1 × 6",
    prompt:
      "Design a Gridfinity bin 2 × 1 units, 6 units tall (42 mm grid, 7 mm height units, outer size 83.5 × 41.5 mm), with the standard base profile under each unit, a stacking lip, three equal compartments along X and a label tab at the back. Centre it on the origin.",
    followups: [
      "Add 6 × 2 mm magnet holes in the bottom of each base unit, at the four Gridfinity positions (26 mm apart).",
      "Use four compartments instead of three.",
    ],
    checks: {
      bbox: { x: [83, 84], y: [41, 42], z: [40, 50] },
      probes: [
        { at: [-10, 0, 30], expect: "empty", label: "compartment is open" },
        { at: [34, 13, 1], expect: "empty", label: "magnet hole at a Gridfinity position" },
      ],
    },
    rubric: [
      "Two base units with the stepped Gridfinity profile",
      "Stacking lip around the top",
      "Four equal compartments",
      "Label tab at the back",
      "Magnet holes under the base",
    ],
  },
  {
    id: "phone-stand",
    version: 1,
    title: "Phone stand with cable channel",
    prompt:
      "Design a desk phone stand: the phone leans back at 65° from horizontal, sits in a slot for phones up to 9 mm thick, and a USB-C cable runs through a channel in the base to the bottom edge of the phone. Smooth, rounded body, about 75 mm wide, front towards −Y.",
    followups: [
      "It must fit a phone with a case, 12 mm thick.",
      "Add shallow recesses on the bottom for rubber feet, 10 mm diameter.",
    ],
    checks: {
      // Upright or printed on its side: compare the sizes regardless of axis.
      sortedSize: [
        [55, 100],
        [65, 140],
        [70, 170],
      ],
    },
    rubric: [
      "A back rest leaning at roughly 65°",
      "A front slot or lip that holds the phone",
      "A cable channel that reaches the phone's bottom edge",
      "Rounded edges, no sharp blocky corners",
      "Recesses on the bottom for feet",
    ],
  },
  {
    id: "edit-file",
    version: 1,
    title: "Change the user's own file in place",
    prompt:
      "I have a wall hook in OpenSCAD at {dir}/wall-hook.scad. Make the hook reach 10 mm further out and add two countersunk holes for 4 mm wood screws to the back plate, one above the other. Change my file, keep its structure.",
    followups: ["Make the back plate 5 mm thick."],
    files: { "wall-hook.scad": WALL_HOOK },
    checks: {
      bbox: { x: [29.5, 30.5], y: [39.5, 40.5], z: [59.5, 60.5] },
      params: [
        { name: "^hook_depth$", equals: 35, label: "hook_depth is 35 (10 mm further out)" },
        { name: "^plate_t$", equals: 5, label: "plate_t is 5" },
      ],
      linked: { file: "wall-hook.scad", minKeptLines: 0.7 },
      tools: [
        { turn: 0, tool: "link_file", label: "the file linked, not copied" },
        { turn: 1, tool: "set_parameters", label: "plate thickness through set_parameters" },
      ],
    },
    rubric: [
      "The hook reaches out to the front with an upturned tip",
      "Two countersunk screw holes through the back plate, one above the other, the wide side at the front",
      "The holes are clear of the arm, so a screwdriver reaches them",
      "The file still looks like the user's: same modules and parameter names",
    ],
  },
];
