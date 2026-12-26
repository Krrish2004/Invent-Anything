import {
  BOOT_DIALOG_START,
  dialogResult,
  feedBootDialog,
  parseBootDialog,
  type DialogStep,
} from "../domain/invention/inventionBootDialog.js";
import {
  GUEST_RUN_START,
  feedGuestRun,
  guestExitResult,
  guestRunReport,
  parseGuestTests,
  type GuestRunState,
} from "../domain/invention/inventionGuestRun.js";
import { err, ok, type Result } from "../domain/result.js";
import { readBootText } from "./inventionBootFiles.js";

export interface BootGuestOptions {
  readonly guestTests?: string | undefined;
  readonly guestTestsAny?: boolean | undefined;
  readonly dialog?: string | undefined;
  readonly exitLine?: boolean | undefined;
}

export interface BootGuest {
  readonly tests: readonly string[] | null | undefined;
  readonly dialog: {
    readonly steps: readonly DialogStep[];
    readonly file: string;
  } | null;
  readonly exitLine: boolean;
}

export interface GuestTally {
  readonly state: GuestRunState;
  readonly dialog: Result<string, string> | null;
}

export const readBootGuest = async (
  options: BootGuestOptions,
): Promise<Result<BootGuest | undefined, string>> => {
  const { guestTests, guestTestsAny, dialog, exitLine = false } = options;
  if (guestTests !== undefined && guestTestsAny === true)
    return err("--guest-tests and --guest-tests-any are mutually exclusive");
  let tests: BootGuest["tests"] = guestTestsAny === true ? null : undefined;
  if (guestTests !== undefined) {
    const text = await readBootText("the guest test list", guestTests);
    if (!text.ok) return text;
    const parsed = parseGuestTests(text.value, guestTests);
    if (!parsed.ok) return parsed;
    tests = parsed.value;
  }
  let parsedDialog: BootGuest["dialog"] = null;
  if (dialog !== undefined) {
    const text = await readBootText("the dialog file", dialog);
    if (!text.ok) return text;
    const parsed = parseBootDialog(text.value, dialog);
    if (!parsed.ok) return parsed;
    parsedDialog = { steps: parsed.value, file: dialog };
  }
  if (tests === undefined && parsedDialog === null && !exitLine)
    return ok(undefined);
  return ok({ tests, dialog: parsedDialog, exitLine });
};

interface GuestSession {
  readonly feed: (chunk: string) => boolean;
  readonly finish: () => GuestTally;
}

export const guestSession = (
  setup: BootGuest,
  write: (text: string) => void,
): GuestSession => {
  let state = GUEST_RUN_START;
  let dialog = BOOT_DIALOG_START;
  const asked = setup.dialog;
  return {
    feed: (chunk) => {
      state = feedGuestRun(state, chunk);
      if (asked !== null) {
        const next = feedBootDialog(asked.steps, dialog, chunk);
        dialog = next.state;
        for (const text of next.send) write(text);
      }
      return setup.exitLine && state.exit !== null;
    },
    finish: () => ({
      state,
      dialog:
        asked === null ? null : dialogResult(asked.steps, dialog, asked.file),
    }),
  };
};

interface GuestVerdict {
  readonly exit: Result<string, string> | undefined;
  readonly passed: readonly string[];
  readonly lines: readonly string[];
  readonly failures: readonly string[];
}

export const guestVerdict = (
  setup: BootGuest | undefined,
  tally: GuestTally | undefined,
): GuestVerdict => {
  if (setup === undefined || tally === undefined)
    return { exit: undefined, passed: [], lines: [], failures: [] };
  const { state, dialog } = tally;
  const report =
    setup.tests === undefined ? undefined : guestRunReport(state, setup.tests);
  const count = state.results.length;
  return {
    exit: setup.exitLine
      ? (guestExitResult(state) ?? err("the guest did not print an EXIT line"))
      : undefined,
    passed: [
      ...(report?.passed === true
        ? [`${count} guest test${count === 1 ? "" : "s"} ok`]
        : []),
      ...(dialog?.ok === true ? [dialog.value] : []),
    ],
    lines: report?.lines ?? [],
    failures: [
      ...(report?.failures ?? []),
      ...(dialog !== null && !dialog.ok ? [dialog.error] : []),
    ],
  };
};
