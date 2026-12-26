import { describe, expect, it } from "vitest";

import {
  DEFAULT_BUILDER_MODEL,
  DEFAULT_PLANNER_MODEL,
} from "./inventionModels.js";

describe("inventionModels", () => {
  it("plans with opus and builds with sonnet", () => {
    expect(DEFAULT_PLANNER_MODEL).toBe("opus");
    expect(DEFAULT_BUILDER_MODEL).toBe("sonnet");
  });
});
