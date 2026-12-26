/** The report formats a batched test run can write. */
export type InventionReportFormat = "vitest-json" | "jest-json" | "junit";

type Outcome = "passed" | "failed";

/** A test file's path made relative to the workspace; a path outside it is returned as given. */
export const relativeTo = (workspace: string, path: string): string => {
  const root = workspace.replace(/[\\/]+$/u, "");
  const normal = path.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/");
  return base !== "" && normal.startsWith(`${base}/`)
    ? normal.slice(base.length + 1)
    : path;
};

const record = (found: Map<string, Outcome>, path: string, outcome: Outcome) =>
  found.set(path, found.get(path) === "failed" ? "failed" : outcome);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fromJson = (text: string): Map<string, Outcome> => {
  const found = new Map<string, Outcome>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return found;
  }
  const results = isRecord(parsed) ? parsed["testResults"] : undefined;
  if (!Array.isArray(results)) return found;
  for (const entry of results) {
    if (!isRecord(entry)) continue;
    const { name, status } = entry;
    if (typeof name !== "string" || name === "") continue;
    if (status === "passed" || status === "failed") record(found, name, status);
  }
  return found;
};

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

const attributes = (source: string): Map<string, string> => {
  const found = new Map<string, string>();
  for (const [, key, value] of source.matchAll(/([\w:.-]+)="([^"]*)"/gu))
    if (key !== undefined && value !== undefined)
      found.set(
        key,
        value.replace(/&(?:amp|lt|gt|quot|apos);/gu, (e) => ENTITIES[e] ?? e),
      );
  return found;
};

/** A pytest classname such as `tests.test_a.TestX` names the file `tests/test_a.py`. */
const classnamePath = (classname: string): string => {
  const parts = classname.split(".");
  const cut = parts.findIndex((part) => /^[A-Z]/u.test(part));
  const module = cut === -1 ? parts : parts.slice(0, cut);
  return `${module.join("/")}.py`;
};

interface Suite {
  readonly key: string | undefined;
  readonly hasFile: boolean;
  readonly bad: boolean;
  cases: number;
}

const caseKey = (attrs: Map<string, string>, suite: Suite | undefined) => {
  const classname = attrs.get("classname");
  return (
    attrs.get("file") ??
    (suite?.hasFile ? suite.key : undefined) ??
    (classname !== undefined && classname !== suite?.key
      ? classnamePath(classname)
      : suite?.key)
  );
};

const fromJunit = (text: string): Map<string, Outcome> => {
  const found = new Map<string, Outcome>();
  const stack: Suite[] = [];
  let current: { key: string | undefined; failed: boolean } | undefined;
  const finishCase = () => {
    if (current?.key !== undefined)
      record(found, current.key, current.failed ? "failed" : "passed");
    for (const suite of stack) suite.cases += 1;
    current = undefined;
  };
  const finishSuite = (suite: Suite) => {
    if ((suite.hasFile || suite.cases === 0) && suite.key !== undefined)
      record(found, suite.key, suite.bad ? "failed" : "passed");
  };
  const tags = text
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gu, "")
    .matchAll(/<(\/?)(testsuite|testcase|failure|error)\b([^>]*?)(\/?)>/gu);
  for (const [, closing, tag, rest = "", selfClosing] of tags) {
    if (tag === "failure" || tag === "error") {
      if (current !== undefined && closing === "") current.failed = true;
    } else if (tag === "testcase") {
      if (closing === "") {
        current = {
          key: caseKey(attributes(rest), stack.at(-1)),
          failed: false,
        };
        if (selfClosing === "/") finishCase();
      } else if (current !== undefined) finishCase();
    } else if (closing === "/") {
      const suite = stack.pop();
      if (suite !== undefined) finishSuite(suite);
    } else {
      const attrs = attributes(rest);
      const file = attrs.get("file");
      const suite: Suite = {
        key: file ?? attrs.get("name"),
        hasFile: file !== undefined,
        bad:
          Number(attrs.get("failures") ?? 0) +
            Number(attrs.get("errors") ?? 0) >
          0,
        cases: 0,
      };
      if (selfClosing === "/") finishSuite(suite);
      else stack.push(suite);
    }
  }
  return found;
};

/** Each test file's outcome in a vitest or jest JSON report or a JUnit XML report; unreadable input gives an empty map. */
export const testFileOutcomes = (
  format: InventionReportFormat,
  text: string,
): Map<string, Outcome> =>
  format === "junit" ? fromJunit(text) : fromJson(text);
