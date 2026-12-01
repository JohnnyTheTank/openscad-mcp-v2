/** The guideline topics, as text for both the resources and the get_guidelines tool. */
import { getInfo } from "../openscad/info.js";
import type { ToolEnv } from "../tools/util.js";
import { activeLearnings, learningsGuidelines } from "../workspace/learnings.js";
import { libraryGuidelines } from "./libraries.js";
import { PRINTING_GUIDELINES } from "./printing.js";
import { OPENSCAD_REFERENCE } from "./reference.js";

export const TOPICS = ["3d-printing", "openscad-reference", "libraries", "learnings"] as const;
export type Topic = (typeof TOPICS)[number];

export const TOPIC_INFO: Record<Topic, { title: string; description: string }> = {
  "3d-printing": {
    title: "3D printing design guidelines",
    description:
      "How to design parametric, FDM-printable parts with this server: workflow, code structure, orientation, printing rules, standard screw sizes, what to check in the images.",
  },
  "openscad-reference": {
    title: "OpenSCAD reference",
    description: "OpenSCAD syntax, shapes, transformations, loops and tested helper modules in short form.",
  },
  libraries: {
    title: "Installed libraries",
    description:
      "The OpenSCAD libraries installed on this machine (BOSL2, NopSCADlib, MCAD …) and how to use them.",
  },
  learnings: {
    title: "Learnings",
    description:
      "Lessons from earlier work in this workspace: the user's corrections and preferences, techniques that failed or worked.",
  },
};

export const guidelineUri = (topic: Topic) => `openscad://guidelines/${topic}`;

export async function guidelineText(env: ToolEnv, topic: Topic, signal?: AbortSignal): Promise<string> {
  if (topic === "3d-printing") return PRINTING_GUIDELINES;
  if (topic === "openscad-reference") return OPENSCAD_REFERENCE;
  if (topic === "learnings") {
    try {
      return learningsGuidelines(await activeLearnings(env.config));
    } catch (e) {
      return `# Learnings from earlier work in this workspace\n\nNot readable: ${(e as Error).message}`;
    }
  }
  try {
    const { bin } = await env.openscad();
    const info = await getInfo(bin, signal);
    return libraryGuidelines(info.libraries, info.userLibraryPath);
  } catch (e) {
    return `# Installed OpenSCAD libraries\n\nUnknown: ${(e as Error).message}`;
  }
}
