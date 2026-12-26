import { describe, expect, it } from "vitest";

import { err, ok } from "../result.js";
import {
  BOOT_DIALOG_START,
  dialogResult,
  feedBootDialog,
  parseBootDialog,
  type DialogState,
  type DialogStep,
} from "./inventionBootDialog.js";

const FILE = "tests/boot_sh.dialog";

const parsed = (text: string): DialogStep[] => {
  const result = parseBootDialog(text, FILE);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (text: string): string => {
  const result = parseBootDialog(text, FILE);
  if (result.ok) throw new Error("the dialog was parsed");
  return result.error;
};

/** The error of a dialog whose third line is `line`, after its `tests/boot_sh.dialog:3: ` prefix. */
const errorAt3 = (line: string): string => {
  const error = errorOf(`# shell\nexpect $ \n${line}\n`);
  const prefix = `${FILE}:3: `;
  if (!error.startsWith(prefix)) throw new Error(`not line 3: ${error}`);
  return error.slice(prefix.length);
};

/** Feed the chunks in turn: what was sent after each one, and the last state. */
const run = (steps: readonly DialogStep[], chunks: readonly string[]) => {
  let state: DialogState = BOOT_DIALOG_START;
  const sent: string[][] = [];
  for (const chunk of chunks) {
    const step = feedBootDialog(steps, state, chunk);
    state = step.state;
    sent.push(step.send);
  }
  return { state, sent };
};

describe("parseBootDialog", () => {
  it("reads every line form with its line number", () => {
    const text = [
      "# log in, then stop the program",
      "expect login: ",
      "send root",
      "",
      "send-hex 03",
      "  expect # ",
      "send-hex 1b 5B 41",
    ].join("\n");
    expect(parsed(text)).toStrictEqual([
      { kind: "expect", text: "login: ", line: 2 },
      { kind: "send", text: "root\n", line: 3 },
      { kind: "send", text: "\u0003", line: 5 },
      { kind: "expect", text: "# ", line: 6 },
      { kind: "send", text: "\u001b[A", line: 7 },
    ]);
  });

  it("takes the text as written after the first space, and drops only a CR line end", () => {
    expect(parsed("expect  two  spaces \r\nsend  x\t\r\n")).toEqual([
      { kind: "expect", text: " two  spaces ", line: 1 },
      { kind: "send", text: " x\t\n", line: 2 },
    ]);
    expect(parsed("expect a\rb\n")[0]?.text).toBe("a\rb");
  });

  it("skips blank lines, lines of spaces and comment lines", () => {
    const steps = parsed("\r\n   \n# one\n\t# two\nexpect ok\n\n");
    expect(steps).toEqual([{ kind: "expect", text: "ok", line: 5 }]);
  });

  it("writes the bytes of send-hex as they are, with no newline", () => {
    const [, stop, more] = parsed("expect $\nsend-hex 03\nsend-hex 00097F\n");
    expect(stop?.text).toBe("\u0003");
    expect(more?.text).toBe("\u0000\t\u007f");
  });

  it("takes 200 steps and a text of 1000 characters", () => {
    const sends = Array.from({ length: 199 }, () => "send x\n").join("");
    expect(parsed(`expect $\n${sends}`)).toHaveLength(200);
    const [long] = parsed(`expect ${"x".repeat(1000)}\n`);
    expect(long?.text).toHaveLength(1000);
  });
});

describe("parseBootDialog errors", () => {
  it("names the file and the line of an unknown step", () => {
    expect(errorOf("expect $\n\nwait 5\n")).toBe(
      'tests/boot_sh.dialog:3: unknown step "wait": write expect <text>, send <text> or send-hex <bytes>',
    );
    expect(errorAt3("expect\tx")).toMatch(/^unknown step "expect\\tx": /u);
    for (const line of ["EXPECT x", "sendhex 03", "send-hexx 03", "="])
      expect(errorAt3(line), line).toMatch(/^unknown step "/u);
  });

  it("refuses a step with no text", () => {
    const wait = "expect needs a text: the serial output to wait for";
    expect(errorAt3("expect")).toBe(wait);
    expect(errorAt3("expect ")).toBe(wait);
    const empty =
      "send needs a text; to send only a newline, write send-hex 0a";
    expect(errorAt3("send")).toBe(empty);
    expect(errorAt3("send \r")).toBe(empty);
    expect(errorAt3("send-hex")).toBe(
      "send-hex needs pairs of hex digits, such as 03",
    );
  });

  it("refuses send-hex values that are not pairs of hex digits from 00 to 7f", () => {
    expect(errorAt3("send-hex 3")).toBe(
      'send-hex needs pairs of hex digits, such as 03 or 1b 5b 41, but the line has "3"',
    );
    for (const value of ["0g", "0x03", "03 4", "ctrl-c", "  "])
      expect(errorAt3(`send-hex ${value}`), value).toContain(
        "send-hex needs pairs of hex digits",
      );
    expect(errorAt3("send-hex 80")).toBe(
      "send-hex takes the bytes 00 to 7f, and 80 is above them",
    );
    expect(errorAt3("send-hex 41 ff 80")).toContain("and ff is above them");
  });

  it("refuses a first step that is no expect", () => {
    const first =
      "the first step must be an expect: wait for output before you send";
    expect(errorOf("# x\nsend ls\n")).toBe(`${FILE}:2: ${first}`);
    expect(errorOf("send-hex 03\nexpect $\n")).toBe(`${FILE}:1: ${first}`);
  });

  it("refuses more than 200 steps and a text of more than 1000 characters", () => {
    const sends = Array.from({ length: 200 }, () => "send x\n").join("");
    expect(errorOf(`expect $\n${sends}`)).toBe(
      "tests/boot_sh.dialog:201: a dialog holds at most 200 steps",
    );
    expect(errorAt3(`expect ${"x".repeat(1001)}`)).toBe(
      "the text of a step holds at most 1000 characters, and this one has 1001",
    );
  });

  it("refuses a file with no step", () => {
    for (const text of ["", "\n\n", "# only a comment\n", "  \r\n"])
      expect(errorOf(text)).toBe("tests/boot_sh.dialog: it holds no step");
  });

  it("reports the first bad line only, and cuts a long line it quotes", () => {
    expect(errorOf("expect\nwait\n")).toMatch(/\.dialog:1: /u);
    const error = errorAt3("w".repeat(500));
    expect(error).toContain("...");
    expect(error.length).toBeLessThan(200);
  });
});

describe("feedBootDialog", () => {
  it("waits for a prompt that arrives in two chunks, then sends", () => {
    const steps = parsed("expect login: \nsend root\n");
    const { state, sent } = run(steps, ["boot\nlog", "in", ": "]);
    expect(sent).toEqual([[], [], ["root\n"]]);
    expect(state).toEqual({ step: 2, buffer: "" });
  });

  it("never sends before the expect in front of it matched", () => {
    const steps = parsed("expect $ \nsend ls\n");
    const { state, sent } = run(steps, ["starting\n", "$", ""]);
    expect(sent).toEqual([[], [], []]);
    expect(state).toEqual({ step: 0, buffer: "starting\n$" });
  });

  it("sends two sends after one expect together, in order", () => {
    const steps = parsed("expect $ \nsend ls\nsend-hex 04\nexpect bye\n");
    const { state, sent } = run(steps, ["$ "]);
    expect(sent).toEqual([["ls\n", "\u0004"]]);
    expect(state.step).toBe(3);
  });

  it("sends the byte of send-hex 03", () => {
    const steps = parsed("expect $\nsend-hex 03\n");
    expect(run(steps, ["$ "]).sent).toEqual([["\u0003"]]);
  });

  it("does not match a later expect against output that came before", () => {
    const steps = parsed("expect ready\nsend go\nexpect done\n");
    const early = run(steps, ["done\nready\n"]);
    expect(early.sent).toEqual([["go\n"]]);
    expect(early.state).toEqual({ step: 2, buffer: "\n" });
    const later = feedBootDialog(steps, early.state, "do");
    expect(later.state.step).toBe(2);
    expect(feedBootDialog(steps, later.state, "ne\n").state.step).toBe(3);
  });

  it("matches each expect once, in order", () => {
    const steps = parsed("expect $\nsend a\nexpect $\nsend b\n");
    expect(run(steps, ["$ ", "a\r\n", "$ "]).sent).toEqual([
      ["a\n"],
      [],
      ["b\n"],
    ]);
    const twoPrompts = run(steps, ["$ $ "]);
    expect(twoPrompts.sent).toEqual([["a\n", "b\n"]]);
    expect(twoPrompts.state).toEqual({ step: 4, buffer: " " });
  });

  it("keeps the last 64 KiB of the output while it waits", () => {
    const steps = parsed("expect $ \nsend ls\n");
    const noise = "x".repeat(40_000);
    const waiting = run(steps, [noise, noise, noise]);
    expect(waiting.state.buffer).toHaveLength(64 * 1024);
    expect(waiting.state.step).toBe(0);
    const prompt = feedBootDialog(steps, waiting.state, "$ ");
    expect(prompt.send).toEqual(["ls\n"]);
  });

  it("takes no more output once every step is done", () => {
    const steps = parsed("expect $\n");
    const done = run(steps, ["$ rest"]).state;
    expect(done).toEqual({ step: 1, buffer: " rest" });
    const next = feedBootDialog(steps, done, "more $");
    expect(next.state).toBe(done);
    expect(next.send).toEqual([]);
  });

  it("returns a new state and leaves the old one as it was", () => {
    const steps = parsed("expect b\n");
    const before = { step: 0, buffer: "a" };
    expect(feedBootDialog(steps, before, "b").state.step).toBe(1);
    expect(before).toEqual({ step: 0, buffer: "a" });
  });
});

describe("dialogResult", () => {
  const steps = parsed("# shell\nexpect $ \nsend ls\nexpect total 3\n");

  it("passes when every step is done, and counts the steps", () => {
    const { state } = run(steps, ["$ ", "ls\r\ntotal 3\r\n"]);
    expect(state.step).toBe(3);
    const all = dialogResult(steps, state, FILE);
    expect(all).toEqual(ok("3 dialog steps done"));
    const one = parsed("expect $\n");
    const single = dialogResult(one, run(one, ["$"]).state, FILE);
    expect(single).toEqual(ok("1 dialog step done"));
  });

  it("names the first expect when nothing came", () => {
    expect(dialogResult(steps, BOOT_DIALOG_START, FILE)).toEqual(
      err(
        'dialog stopped at tests/boot_sh.dialog:2: "$ " never appeared; no serial output came',
      ),
    );
    expect(dialogResult(steps, run(steps, ["boot\n"]).state, FILE)).toEqual(
      err(
        'dialog stopped at tests/boot_sh.dialog:2: "$ " never appeared; the serial output ends: boot\\x0a',
      ),
    );
  });

  it("names the expect that still waits and the output since the last step", () => {
    const { state } = run(steps, ["$ ", "ls\r\ntotal 4\r\n$ "]);
    expect(dialogResult(steps, state, FILE)).toEqual(
      err(
        'dialog stopped at tests/boot_sh.dialog:4: "total 3" never appeared; the serial output since the last step ends: ls\\x0d\\x0atotal 4\\x0d\\x0a$ ',
      ),
    );
    const silent = run(steps, ["$ "]).state;
    const result = dialogResult(steps, silent, FILE);
    expect(result.ok ? "" : result.error).toMatch(
      /never appeared; no serial output came since the last step$/u,
    );
  });

  it("shows the last 200 characters of that output", () => {
    const output = `${"a".repeat(300)}${"b".repeat(150)}\u001b[0m`;
    const result = dialogResult(steps, run(steps, [output]).state, FILE);
    const shown = `${"a".repeat(46)}${"b".repeat(150)}\\x1b[0m`;
    expect(result.ok ? "" : result.error).toBe(
      `dialog stopped at ${FILE}:2: "$ " never appeared; the serial output ends: ${shown}`,
    );
  });
});
