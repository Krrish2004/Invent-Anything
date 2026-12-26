/**
 * The files of the smallest C project the `make test` runner detection recognises. Test files given
 * as extra goals (`make test tests/test_x.c`, as IA appends discovered tests) or as `TESTS=` run alone.
 * Each run builds in its own folder, and the sources go into an archive, so the linker takes only
 * the objects a test needs: an unrelated source that does not compile (another builder's file in
 * progress) leaves the test alone, while a needed one fails the link and its compiler errors print.
 * A folder one or two levels down with a Makefile and a src directory contributes its sources
 * to the archive, using its own include folders first.
 */
export const C_MAKEFILE = [
  "CFLAGS = -std=c11 -Wall -Wextra -Werror -Isrc -Itests",
  "SRCS := $(wildcard src/*.c)",
  "GOALS := $(filter tests/%.c,$(MAKECMDGOALS))",
  "TESTS ?= $(if $(GOALS),$(GOALS),$(wildcard tests/test_*.c))",
  "# A part is a folder one or two levels down with its own Makefile and src directory.",
  '# Its src/*.c join the host tests: #include "../<part>/src/<x>.h".',
  "PARTS := $(foreach p,$(patsubst %/Makefile,%,$(wildcard */Makefile */*/Makefile)),$(if $(wildcard $(p)/src/.),$(p)))",
  "PART_SRCS := $(foreach p,$(PARTS),$(filter-out $(p)/src/kmain.c,$(wildcard $(p)/src/*.c)))",
  "",
  ".PHONY: test",
  "test:",
  "\t@set -e; run=$$(mktemp -d build/run.XXXXXX 2>/dev/null || (mkdir -p build && mktemp -d build/run.XXXXXX)); \\",
  "\tmkdir -p $$run/obj; \\",
  "\tfor s in $(SRCS); do \\",
  "\t\to=$$run/obj/$$(basename $$s .c).o; \\",
  "\t\t$(CC) $(CFLAGS) -c $$s -o $$o 2>$$o.err || rm -f $$o; \\",
  "\tdone; \\",
  "\tfor s in $(PART_SRCS); do \\",
  "\t\td=$$(dirname $$(dirname $$s)); o=$$run/obj/$$(echo $$s | tr / _).o; \\",
  "\t\t$(CC) -I$$d/src -I$$d/arch $(CFLAGS) -c $$s -o $$o 2>$$o.err || rm -f $$o; \\",
  "\tdone; \\",
  "\tobjs=$$(ls $$run/obj/*.o 2>/dev/null || true); \\",
  '\tif [ -n "$$objs" ]; then ar rcs $$run/libsrc.a $$objs; fi; \\',
  "\tstatus=0; \\",
  "\tfor t in $(TESTS); do \\",
  "\t\tbin=$$run/$$(basename $$t .c); \\",
  '\t\techo "== $$t"; \\',
  "\t\tlib=$$([ -f $$run/libsrc.a ] && echo $$run/libsrc.a || true); \\",
  "\t\tif ! $(CC) $(CFLAGS) $$t $$lib -o $$bin; then \\",
  "\t\t\tcat $$run/obj/*.err >&2 2>/dev/null || true; status=1; break; \\",
  "\t\tfi; \\",
  "\t\tif ! $$bin; then status=1; break; fi; \\",
  "\tdone; \\",
  "\tcase $$run in build/run.*) rm -r $$run;; esac; \\",
  "\texit $$status",
  "",
  "# Test files named as goals are inputs of `test`, not targets to make.",
  "tests/%.c: ;",
  "",
].join("\n");

export const CHECK_H = `#ifndef CHECK_H
#define CHECK_H

#include <stdio.h>
#include <stdlib.h>

/* Fails the test binary with file:line when the condition is false. */
#define CHECK(cond)                                                    \\
  do {                                                                 \\
    if (!(cond)) {                                                     \\
      fprintf(stderr, "%s:%d: CHECK(%s) failed\\n", __FILE__, __LINE__, \\
              #cond);                                                  \\
      exit(1);                                                         \\
    }                                                                  \\
  } while (0)

#endif
`;

/** Relative path and body of each file written for a C workspace. */
export const C_SCAFFOLD_FILES: readonly (readonly [string, string])[] = [
  ["Makefile", C_MAKEFILE],
  ["tests/check.h", CHECK_H],
  [".gitignore", "build/\n"],
];
