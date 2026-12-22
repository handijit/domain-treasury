import { fileURLToPath } from "node:url";

import { library } from "@handijitcom/config/vitest";
import { mergeConfig } from "vitest/config";

const lib = fileURLToPath(new URL("./lib/", import.meta.url));

// Testing Library's cleanup and act environment; the jsdom project only.
const DOM_SETUP = "./vitest.setup.dom.ts";

// Node (node:sqlite in memory) and jsdom projects, 100 % coverage. The logic-free entry barrels
// and the type-only files are measured by the surface tests.
const preset = library({
  barrels: [
    "lib/index.ts",
    "lib/sqlite.ts",
    "lib/react.ts",
    "lib/testing.ts",
    "lib/types/**",
  ],
});

// A busy machine is slow, not wrong: a test fails by its result, not by five seconds.
const TEST_TIMEOUT_MS = 30_000;

const projects = preset.test?.projects?.map((project) =>
  typeof project === "object" && "test" in project
    ? mergeConfig(project, {
        test: {
          testTimeout: TEST_TIMEOUT_MS,
          setupFiles: project.test?.name === "jsdom" ? [DOM_SETUP] : [],
        },
      })
    : project
);

export default mergeConfig(
  { ...preset, test: { ...preset.test, projects } },
  {
    resolve: {
      // The published names of this package's entries point at their barrels, as in
      // tsconfig.json: the entries import each other by those names, as consumers do.
      alias: [
        {
          find: /^@handijitcom\/domain-treasury$/,
          replacement: `${lib}index.ts`,
        },
        {
          find: /^@handijitcom\/domain-treasury\/(sqlite|react|testing)$/,
          replacement: `${lib}$1.ts`,
        },
      ],
    },
  }
);
