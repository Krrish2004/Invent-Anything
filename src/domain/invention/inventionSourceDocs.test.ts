import { describe, expect, it } from "vitest";
import { exportDocs, fileDoc } from "./inventionSourceDocs.js";

const tsFile = `/**
 * Parses ledgers.
 *   Strict and fast.
 */
import { z } from "zod";

/** Reads a ledger. */
export const readLedger = (path: string): string => path;

/**
 * Writes a ledger
 * to disk.
 */
export function writeLedger(path: string): void {}

export class Bare {}

// plain comment, not a doc
export type Id = string;
`;

const pyFile = `#!/usr/bin/env python
# comment
"""Store module.

Keeps records.
"""
import os

def get(key: str) -> str:
    """Return the value
    for a key."""
    return key

class Store:
    '''A store.'''

def bare(x):
    return x

async def fetch(
    url: str,
) -> bytes:
    """Fetch bytes."""
`;

const goFile = `// Package store keeps records.
// It is small.
package store

// Get returns a value.
// It never fails.
func Get(key string) string { return key }

func Bare() {}

// Store holds data.
type Store struct {
	items map[string]string
}

// Size reports the count.
func (s *Store) Size() int { return 0 }
`;

const rsFile = `//! Store crate.
//! Keeps records.

use std::fmt;

/// Gets a value.
/// Never fails.
#[inline]
pub fn get(key: &str) -> String { key.to_string() }

pub struct Bare;

/// A store.
pub struct Store { items: Vec<String> }
`;

const cFile = `/*
 * Serial driver for the 16550 UART.
 *   Polls the line status, no interrupts.
 */
#include "serial.h"

int serial_init(void) { return 0; }
`;

const cLineFile = `// Byte ring with a fixed size.
// One producer, one consumer.

#include "ring.h"
`;

const cHeader = `#ifndef RING_H
#define RING_H

/** Byte ring shared by the serial and keyboard drivers. */

#include <stddef.h>

struct ring { size_t head; };

#endif
`;

const cLicensed = `// SPDX-License-Identifier: MIT
/*
 * Copyright (c) 2026 The Example Authors.
 */

/* Token bucket that limits how fast frames are sent. */
#include "bucket.h"
`;

const cTagged = `// SPDX-License-Identifier: GPL-2.0
// Control queue of the GPU driver.

#include "q.h"
`;

describe("fileDoc", () => {
  it("reads a leading TS block comment and strips markers", () => {
    expect(fileDoc("typescript", tsFile)).toBe(
      "Parses ledgers. Strict and fast.",
    );
  });

  it("does not take a doc attached to the first export", () => {
    expect(
      fileDoc("typescript", "/** Reads. */\nexport const a = 1;\n"),
    ).toBeNull();
    expect(
      fileDoc("typescript", "import x from 'y';\n/** Doc */\n"),
    ).toBeNull();
  });

  it("reads a Python module docstring after a shebang and comments", () => {
    expect(fileDoc("python", pyFile)).toBe("Store module. Keeps records.");
    expect(fileDoc("python", 'import os\n"""late"""\n')).toBeNull();
  });

  it("reads the Go comment block directly above package", () => {
    expect(fileDoc("go", goFile)).toBe(
      "Package store keeps records. It is small.",
    );
    expect(fileDoc("go", "// stray\n\npackage x\n")).toBeNull();
    expect(fileDoc("go", "package x\n")).toBeNull();
  });

  it("reads Rust //! lines", () => {
    expect(fileDoc("rust", rsFile)).toBe("Store crate. Keeps records.");
    expect(fileDoc("rust", "/// item doc\npub fn a() {}\n")).toBeNull();
  });

  it("is null without a language", () => {
    expect(fileDoc(null, tsFile)).toBeNull();
  });
});

describe("fileDoc for C", () => {
  it("reads a leading block comment and strips its markers", () => {
    expect(fileDoc("c", cFile)).toBe(
      "Serial driver for the 16550 UART. Polls the line status, no interrupts.",
    );
  });

  it("reads a leading run of // lines", () => {
    expect(fileDoc("c", cLineFile)).toBe(
      "Byte ring with a fixed size. One producer, one consumer.",
    );
    expect(fileDoc("c", "/// Doxygen style.\n//! Second line.\n")).toBe(
      "Doxygen style. Second line.",
    );
  });

  it("skips include guard lines before the comment", () => {
    expect(fileDoc("c", cHeader)).toBe(
      "Byte ring shared by the serial and keyboard drivers.",
    );
    expect(fileDoc("c", "#pragma once\n// Ring API.\n")).toBe("Ring API.");
  });

  it("passes over licence comments and takes the next leading comment", () => {
    expect(fileDoc("c", cLicensed)).toBe(
      "Token bucket that limits how fast frames are sent.",
    );
    const licenceOnly = "/* Copyright 2026 Example. */\nint x;\n";
    expect(fileDoc("c", licenceOnly)).toBeNull();
    expect(fileDoc("c", "// licensed under MIT\n")).toBeNull();
    expect(fileDoc("c", "/* SPDX: MIT */\n")).toBeNull();
    const spelled = "// Under the MIT licence.\n\n// Ring API.\n";
    expect(fileDoc("c", spelled)).toBe("Ring API.");
  });

  it("takes the // lines below an SPDX tag line as the next comment", () => {
    expect(fileDoc("c", cTagged)).toBe("Control queue of the GPU driver.");
    expect(fileDoc("c", "// SPDX-License-Identifier: MIT\n")).toBeNull();
    const attached = "// SPDX-License-Identifier: MIT\n// Adds.\nint add();\n";
    expect(fileDoc("c", attached)).toBeNull();
  });

  it("passes over a comment that holds no word", () => {
    expect(fileDoc("c", "/*======*/\n/* Serial driver. */\n")).toBe(
      "Serial driver.",
    );
    expect(fileDoc("c", "/**/\n")).toBeNull();
  });

  it("is null when code comes first", () => {
    expect(fileDoc("c", '#include "a.h"\n\n/* Late. */\n')).toBeNull();
    expect(fileDoc("c", "int x;\n// Late.\n")).toBeNull();
    expect(fileDoc("c", "#define RING_SIZE 256\n// Late.\n")).toBeNull();
    expect(fileDoc("c", "/* a */ int x;\n")).toBeNull();
    expect(fileDoc("c", "/* never closed\nint x;\n")).toBeNull();
    expect(fileDoc("c", "")).toBeNull();
  });

  it("does not take a comment attached to the first declaration", () => {
    const onFunction = "/* Adds two numbers. */\nint add(int a, int b);\n";
    expect(fileDoc("c", onFunction)).toBeNull();
    const onMacro = "// Size of the ring.\n#define RING_SIZE 256\n";
    expect(fileDoc("c", onMacro)).toBeNull();
    const beforeGuard = "/* Ring API. */\n#ifndef RING_H\n#define RING_H\n";
    expect(fileDoc("c", beforeGuard)).toBe("Ring API.");
    const beforeDefine = "/* Ring API. */\n#define RING_H\n";
    expect(fileDoc("c", beforeDefine)).toBe("Ring API.");
  });

  it("takes a file comment that another comment directly follows", () => {
    expect(fileDoc("c", "/* Ring API. */\n// More detail.\nint x;\n")).toBe(
      "Ring API.",
    );
    expect(fileDoc("c", "// Ring API.\n/* More detail. */\n\nint x;\n")).toBe(
      "Ring API.",
    );
  });

  it("reads a file with CRLF line ends", () => {
    const crlf = "/* Serial driver. */\r\n\r\nint x;\r\n";
    expect(fileDoc("c", crlf)).toBe("Serial driver.");
  });

  it("reads a file that starts with a byte order mark", () => {
    const mark = String.fromCodePoint(0xfeff);
    expect(fileDoc("c", `${mark}/* Ring API. */\n`)).toBe("Ring API.");
  });
});

describe("exportDocs", () => {
  const docOf = (
    entries: { signature: string; doc: string | null }[],
    start: string,
  ) => entries.find((entry) => entry.signature.startsWith(start))?.doc;

  it("pairs TS exports with the block above, also for export const", () => {
    const docs = exportDocs("typescript", tsFile);
    expect(docOf(docs, "export const readLedger")).toBe("Reads a ledger.");
    expect(docOf(docs, "export function writeLedger")).toBe(
      "Writes a ledger to disk.",
    );
    expect(docOf(docs, "export class Bare")).toBeNull();
    expect(docOf(docs, "export type Id")).toBeNull();
  });

  it("pairs Python docstrings after def and class, multi-line signatures too", () => {
    const docs = exportDocs("python", pyFile);
    expect(docOf(docs, "def get")).toBe("Return the value for a key.");
    expect(docOf(docs, "class Store")).toBe("A store.");
    expect(docOf(docs, "def bare")).toBeNull();
    expect(docOf(docs, "async def fetch")).toBe("Fetch bytes.");
  });

  it("pairs Go // blocks directly above, methods included", () => {
    const docs = exportDocs("go", goFile);
    expect(docOf(docs, "func Get")).toBe(
      "Get returns a value. It never fails.",
    );
    expect(docOf(docs, "func Bare")).toBeNull();
    expect(docOf(docs, "type Store")).toBe("Store holds data.");
    expect(docOf(docs, "func (s *Store) Size")).toBe("Size reports the count.");
  });

  it("pairs Rust /// lines, skipping attributes", () => {
    const docs = exportDocs("rust", rsFile);
    expect(docOf(docs, "pub fn get")).toBe("Gets a value. Never fails.");
    expect(docOf(docs, "pub struct Bare")).toBeNull();
    expect(docOf(docs, "pub struct Store")).toBe("A store.");
  });

  it("keeps the publicInterface signatures, sorted", () => {
    const signatures = exportDocs("go", goFile).map((e) => e.signature);
    expect(signatures).toEqual([...signatures].sort());
    expect(signatures).toHaveLength(4);
  });

  it("is empty without a language", () => {
    expect(exportDocs(null, tsFile)).toEqual([]);
  });
});
