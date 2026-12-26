import { describe, expect, it } from "vitest";

import {
  DEFAULT_BUILDER_MODEL,
  DEFAULT_PLANNER_MODEL,
} from "../../domain/invention/inventionModels.js";
import { CONFIGURE_INVENTION_TEXT } from "./inventionConfigureToolTexts.js";
import { PLAN_INVENTION_TEXT } from "./inventionPlanToolText.js";

const plannerDefault = `default ${DEFAULT_PLANNER_MODEL}`;
const builderDefault = `default ${DEFAULT_BUILDER_MODEL}`;

describe("v19 model defaults in the tool texts", () => {
  it("names the planner's default model on plan_invention", () => {
    expect(PLAN_INVENTION_TEXT.description).toContain(plannerDefault);
  });

  it("names both default models on configure_invention", () => {
    const text = CONFIGURE_INVENTION_TEXT.description;
    expect(text).toContain(plannerDefault);
    expect(text).toContain(builderDefault);
  });

  it("gives each preset its own default on configure_invention", () => {
    const text = CONFIGURE_INVENTION_TEXT.description;
    // The text describes `builder` (...) first and `planner` (...) after it.
    const builderAt = text.indexOf("`builder` (");
    const plannerAt = text.indexOf("`planner` (");
    expect(builderAt).toBeGreaterThanOrEqual(0);
    expect(plannerAt).toBeGreaterThan(builderAt);
    expect(text.slice(builderAt, plannerAt)).toContain(builderDefault);
    expect(text.slice(plannerAt)).toContain(plannerDefault);
  });
});
