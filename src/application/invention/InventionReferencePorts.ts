import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { Result } from "../../domain/result.js";

/** A reference file read for citing by path and digest, such as an authoritative C header. */
export interface InventionReferenceFile {
  /** The real absolute path, after symlinks. */
  readonly path: string;
  /** The sha256 of the file's bytes, in lowercase hex. */
  readonly sha256: string;
  /** The number of bytes read, which is the file's size unless the file changed under the read or the file system reports none. */
  readonly bytes: number;
  /** The content decoded as UTF-8 without a leading byte order mark; a byte that is not UTF-8 reads as U+FFFD. */
  readonly text: string;
}

/** Probe port for reference files, which may lie outside the workspace. */
export interface InventionReferencePorts {
  /** The text file at an absolute path the caller names; a path that is relative, missing, a directory, above the size limit or not text is refused. Writes nothing. */
  readonly readReference?: (
    path: string,
    operation: string,
  ) => Promise<Result<InventionReferenceFile, AnalysisError>>;
}
