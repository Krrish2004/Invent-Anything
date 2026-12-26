import { describe, expect, it } from "vitest";
import { progressEvent } from "./inventionProgressEvents.js";

describe("progressEvent", () => {
  const now = () => new Date("2026-11-15T10:00:00.000Z");

  it("stamps the time and keeps the counts", () => {
    expect(
      progressEvent(
        "reverify_invention",
        "built",
        { done: 2, total: 5, node_id: "1.1" },
        now,
      ),
    ).toEqual({
      at: "2026-11-15T10:00:00.000Z",
      operation: "reverify_invention",
      event: "built",
      node_id: "1.1",
      done: 2,
      total: 5,
    });
  });

  it("leaves node_id out when there is none", () => {
    expect(
      progressEvent(
        "survey_invention_tests",
        "started",
        { done: 0, total: 3 },
        now,
      ),
    ).not.toHaveProperty("node_id");
  });
});
