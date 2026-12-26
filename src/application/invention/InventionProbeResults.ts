/** The outcome of a mutation check: mutants tried, mutants killed and the survivors. */
export interface InventionMutationRun {
  readonly mutants: number;
  readonly killed: number;
  readonly survivors: readonly {
    readonly file: string;
    readonly line: number;
    readonly operator: string;
    /** Where on the line the edit starts (1-based) and what it replaced and put there. */
    readonly column?: number;
    readonly original?: string;
    readonly replacement?: string;
    /** The original source line the mutant changed. */
    readonly source?: string;
  }[];
}

/** One source file read for drafting: its doc comment, documented exports and internal imports. */
export interface InventionSourceDescription {
  readonly path: string;
  readonly doc: string | null;
  readonly exports: readonly {
    readonly signature: string;
    readonly doc: string | null;
  }[];
  readonly imports: readonly string[];
}

/** A temporary copy of the workspace for checks that change files. */
export interface InventionSandbox {
  readonly root: string;
  readonly dispose: () => Promise<void>;
}
