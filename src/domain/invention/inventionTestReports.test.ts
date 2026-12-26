import { describe, expect, it } from "vitest";
import { relativeTo, testFileOutcomes } from "./inventionTestReports.js";

const vitestJson = JSON.stringify({
  numTotalTestSuites: 2,
  success: false,
  testResults: [
    {
      assertionResults: [{ fullName: "ok", status: "passed", title: "ok" }],
      status: "passed",
      message: "",
      name: "/work/space/src/a.test.ts",
    },
    {
      assertionResults: [{ fullName: "bad", status: "failed", title: "bad" }],
      status: "failed",
      message: "",
      name: "/work/space/src/b.test.ts",
    },
  ],
});

const jestJson = JSON.stringify({
  numFailedTests: 1,
  testResults: [
    { name: "src/x.test.js", status: "passed", assertionResults: [] },
    { name: "src/y.test.js", status: "failed", assertionResults: [] },
    { name: "src/z.test.js", status: "pending", assertionResults: [] },
  ],
});

const vitestJunit = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="2" failures="1" errors="0">
    <testsuite name="a.test.ts" tests="1" failures="0" errors="0" skipped="0">
        <testcase classname="a.test.ts" name="ok" time="0.001">
        </testcase>
    </testsuite>
    <testsuite name="b.test.ts" tests="1" failures="1" errors="0" skipped="0">
        <testcase classname="b.test.ts" name="bad" time="0.004">
            <failure message="expected 1 to be 2" type="AssertionError">
AssertionError: &lt;x&gt;
            </failure>
        </testcase>
    </testsuite>
</testsuites>`;

const pytestJunit = `<?xml version="1.0" encoding="utf-8"?><testsuites name="pytest tests"><testsuite name="pytest" errors="0" failures="1" skipped="0" tests="2"><testcase classname="tests.test_a" name="test_a" time="0.000" /><testcase classname="tests.test_b.TestX" name="test_b" time="0.001"><failure message="assert 0">self = &lt;x&gt;</failure></testcase></testsuite></testsuites>`;

describe("testFileOutcomes", () => {
  it("reads a vitest JSON report", () => {
    expect(testFileOutcomes("vitest-json", vitestJson)).toEqual(
      new Map([
        ["/work/space/src/a.test.ts", "passed"],
        ["/work/space/src/b.test.ts", "failed"],
      ]),
    );
  });

  it("reads a jest JSON report and skips other statuses", () => {
    expect(testFileOutcomes("jest-json", jestJson)).toEqual(
      new Map([
        ["src/x.test.js", "passed"],
        ["src/y.test.js", "failed"],
      ]),
    );
  });

  it("reads a vitest JUnit report", () => {
    expect(testFileOutcomes("junit", vitestJunit)).toEqual(
      new Map([
        ["a.test.ts", "passed"],
        ["b.test.ts", "failed"],
      ]),
    );
  });

  it("reads a pytest JUnit report through testcase classnames", () => {
    expect(testFileOutcomes("junit", pytestJunit)).toEqual(
      new Map([
        ["tests/test_a.py", "passed"],
        ["tests/test_b.py", "failed"],
      ]),
    );
  });

  it("prefers file attributes on suites and testcases", () => {
    const xml = `<testsuites>
      <testsuite file="s/a.test.ts" name="A" failures="0" errors="1"><testcase name="t"/></testsuite>
      <testsuite name="pytest" failures="0" errors="0">
        <testcase classname="c" file="p/ok.py" name="t1"/>
        <testcase classname="c" file="p/bad.py" name="t2"><error message="boom"/></testcase>
      </testsuite>
      <testsuite name="empty.test.ts" failures="0" errors="0"/>
      <testsuite name="broken.test.ts" failures="0" errors="2"/>
    </testsuites>`;
    expect(testFileOutcomes("junit", xml)).toEqual(
      new Map([
        ["s/a.test.ts", "failed"],
        ["p/ok.py", "passed"],
        ["p/bad.py", "failed"],
        ["empty.test.ts", "passed"],
        ["broken.test.ts", "failed"],
      ]),
    );
  });

  it.each(["vitest-json", "jest-json", "junit"] as const)(
    "gives an empty map for garbage and empty %s input",
    (format) => {
      for (const text of [
        "",
        "not a report",
        "{",
        "[]",
        '{"testResults":3}',
        "<a>",
      ])
        expect(testFileOutcomes(format, text).size).toBe(0);
    },
  );
});

describe("relativeTo", () => {
  it("strips the workspace prefix and keeps outside paths", () => {
    expect(relativeTo("/work/space", "/work/space/src/a.ts")).toBe("src/a.ts");
    expect(relativeTo("/work/space/", "/work/space/a.ts")).toBe("a.ts");
    expect(relativeTo("/work/space", "/work/spacey/a.ts")).toBe(
      "/work/spacey/a.ts",
    );
    expect(relativeTo("/work/space", "src/a.ts")).toBe("src/a.ts");
  });
});
