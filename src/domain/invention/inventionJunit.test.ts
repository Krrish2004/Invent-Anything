import { describe, expect, it } from "vitest";
import { verificationJunit } from "./inventionJunit.js";

describe("verificationJunit", () => {
  it("lists one passing case per built node and the replay", () => {
    expect(
      verificationJunit(
        "T",
        { ok: true, problems: [], built_nodes: ["1"] },
        [],
        "match",
      ),
    ).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuite name="T" tests="2" failures="0">',
        '  <testcase name="digests 1"/>',
        '  <testcase name="event log replay"/>',
        "</testsuite>",
        "",
      ].join("\n"),
    );
  });

  it("fails modified nodes and a replay mismatch, escaping text", () => {
    const xml = verificationJunit(
      `A&B<"'>`,
      {
        ok: false,
        built_nodes: ["1", "2"],
        problems: [
          "Node 2's files changed since its build",
          "The event log does not replay to the ledger",
        ],
      },
      ["2"],
      "mismatch",
    );
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuite name="A&amp;B&lt;&quot;&apos;&gt;" tests="3" failures="2">',
        '  <testcase name="digests 1"/>',
        '  <testcase name="digests 2">',
        '    <failure message="Node 2&apos;s files changed since its build"/>',
        "  </testcase>",
        '  <testcase name="event log replay">',
        '    <failure message="The event log does not replay to the ledger"/>',
        "  </testcase>",
        "</testsuite>",
        "",
      ].join("\n"),
    );
  });

  it("fails an unreadable log through its problem text", () => {
    const xml = verificationJunit(
      "T",
      {
        ok: false,
        built_nodes: [],
        problems: ["The event log cannot be read: bad"],
      },
      [],
      "absent",
    );
    expect(xml).toContain(
      '<failure message="The event log cannot be read: bad"/>',
    );
    expect(xml).toContain('tests="1" failures="1"');
  });
});
