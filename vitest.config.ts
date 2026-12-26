import { defineConfig } from "vitest/config";
// Files mocking node:fs/promises must not share a cached module graph.
const isolated = [
  "src/invention/Invention{FileStage,ConfigFileErrors,BriefFile}.test.ts",
];
export default defineConfig({
  test: {
    maxWorkers: 2,
    testTimeout: 60000,
    hookTimeout: 60000,
    projects: [
      {
        extends: true,
        test: {
          name: "source",
          include: ["src/**/*.test.ts"],
          exclude: isolated,
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: "boundary",
          include: ["tests/**/*.test.ts", ...isolated],
        },
      },
    ],
  },
});
