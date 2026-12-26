import { describe, expect, it } from "vitest";
import { err, ok } from "../../domain/result.js";
import { survivingFailure, unsurveyed } from "./InventionSurveyFailure.js";

const survey = unsurveyed("1.2", new Error("boom"));
const failure = { message: "bad", userMessage: "user  says\nno" } as never;

describe("unsurveyed", () => {
  it("is weak, scoreless and names the reason with whitespace collapsed", () => {
    expect(unsurveyed("1.2", failure)).toEqual({
      row: { node_id: "1.2", mutants: 0, killed: 0, score: null, weak: true },
      brief: null,
      limitations: ["Node 1.2 could not be surveyed: user says no"],
    });
  });

  it("falls back to the message of an error or a plain value", () => {
    expect(unsurveyed("a", new Error("x\ty")).limitations).toEqual([
      "Node a could not be surveyed: x y",
    ]);
    expect(unsurveyed("a", "plain").limitations).toEqual([
      "Node a could not be surveyed: plain",
    ]);
  });
});

describe("survivingFailure", () => {
  it("returns an ok result untouched", async () => {
    const result = ok(survey);
    expect(await survivingFailure("1", async () => result)).toBe(result);
  });

  it("turns an error into an unsurveyed node when not aborted", async () => {
    const result = await survivingFailure("1", async () => err(failure));
    expect(result).toEqual(ok(unsurveyed("1", failure)));
  });

  it("returns the error as is when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const failed = err(failure);
    const result = await survivingFailure(
      "1",
      async () => failed,
      controller.signal,
    );
    expect(result).toBe(failed);
  });

  it("keeps an ok result when aborted and an unaborted signal still converts errors", async () => {
    const controller = new AbortController();
    const live = await survivingFailure(
      "1",
      async () => err(failure),
      controller.signal,
    );
    expect(live).toEqual(ok(unsurveyed("1", failure)));
    controller.abort();
    const result = ok(survey);
    expect(
      await survivingFailure("1", async () => result, controller.signal),
    ).toBe(result);
  });

  it("converts a throw, but rethrows when aborted", async () => {
    const boom = new Error("boom");
    expect(
      await survivingFailure("7", async () => Promise.reject(boom)),
    ).toEqual(ok(unsurveyed("7", boom)));
    const controller = new AbortController();
    controller.abort();
    await expect(
      survivingFailure(
        "7",
        async () => Promise.reject(boom),
        controller.signal,
      ),
    ).rejects.toBe(boom);
  });
});
