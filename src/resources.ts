/** Resources: the guidelines, and every design's current code. */
import { ProtocolError, ProtocolErrorCode, ResourceTemplate } from "@modelcontextprotocol/server";
import { UserError } from "./errors.js";
import { guidelineText, guidelineUri, TOPIC_INFO, TOPICS } from "./guidelines/index.js";
import type { ToolEnv } from "./tools/util.js";
import { listDesigns, readDesign } from "./workspace/designs.js";

export function registerResources(env: ToolEnv) {
  const { server, config } = env;

  for (const topic of TOPICS) {
    server.registerResource(
      `guidelines-${topic}`,
      guidelineUri(topic),
      {
        title: TOPIC_INFO[topic].title,
        description: TOPIC_INFO[topic].description,
        mimeType: "text/markdown",
      },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: await guidelineText(env, topic) }],
      }),
    );
  }

  server.registerResource(
    "design",
    new ResourceTemplate("openscad://design/{name}", {
      list: async () => ({
        resources: (await listDesigns(config)).map((d) => ({
          uri: `openscad://design/${d.name}`,
          name: d.name,
          title: d.description ?? d.name,
          mimeType: "application/x-openscad",
        })),
      }),
    }),
    {
      title: "Design source",
      description: "The current OpenSCAD code of a design in the workspace.",
      mimeType: "application/x-openscad",
    },
    async (uri, vars) => {
      const name = Array.isArray(vars.name) ? vars.name[0] : vars.name;
      try {
        const design = await readDesign(config, String(name));
        return { contents: [{ uri: uri.href, mimeType: "application/x-openscad", text: design.code }] };
      } catch (e) {
        if (e instanceof UserError) throw new ProtocolError(ProtocolErrorCode.InvalidParams, e.message);
        throw e;
      }
    },
  );
}
