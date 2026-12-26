import type { ToolExample } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** The v8 examples of `decide_invention_node`: a split with a system test, and a pinned file. */
export const DECIDE_V8_EXAMPLES: readonly ToolExample[] = [
  {
    title: "Split with a glue test that waits for output (invention-expect)",
    input: {
      workspace,
      node_id: "1",
      decision: {
        kind: "split",
        glue: "The server starts the router and answers on a port.",
        integration: "tests",
        test_command: [
          "rea",
          "invention-expect",
          "--pattern",
          "listening on 8080",
          "--timeout-ms",
          "10000",
          "--",
          "node",
          "src/server.js",
        ],
        children: [
          { title: "Router", goal: "Map a path to a handler." },
          { title: "Server", goal: "Listen and dispatch requests." },
        ],
      },
    },
  },
  {
    title: "Pin a prebuilt file by its digest",
    input: {
      workspace,
      node_id: "1.2",
      decision: {
        kind: "buildable",
        interface: "A kernel image at vendor/bzImage",
        approach: "Use the prebuilt kernel image as is.",
        test_plan: "None: the file is pinned by digest, not built.",
        estimated_loc: 1,
        depends_on: [],
        existing: {
          source: {
            kind: "file",
            path: "vendor/bzImage",
            sha256:
              "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          },
        },
      },
    },
  },
];
