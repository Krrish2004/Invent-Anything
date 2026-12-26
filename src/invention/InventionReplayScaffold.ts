/**
 * The text of `tests/replay.h`, written for a C or kernel workspace beside
 * `tests/check.h`: a host test of driver logic replays a slice of a recorded
 * register trace (`refs/traces/<name>.trace`) through it. The reads get the
 * recorded values, the writes are compared in order, and the first difference
 * stops the test with its step number. Written for the flags of the host tests
 * (`C_MAKEFILE`: `-std=c11 -Wall -Wextra -Werror`, 64-bit Linux with glibc) and
 * compiled and run by the compile cases of `InventionReplayScaffold.test.ts`,
 * which skip when neither `cc` nor `gcc` is on PATH. Every backslash of the C
 * text is written twice, as `CHECK_H` does. Each function is `static inline`,
 * because an unused static function is a warning and so an error.
 */
export const REPLAY_H = `#ifndef REPLAY_H
#define REPLAY_H

#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* A host test of driver logic replays a slice of a register trace
   (refs/traces/<name>.trace): the reads get the recorded values, the writes are
   compared in order, and the first difference stops the test with its step
   number (an access taken, counted from 1); the path is relative to the
   workspace root, where make runs the test. With a logic struct of function
   pointers:
   struct x_ops { uint32_t (*read32)(void *ctx, uint32_t offset);
                  void (*write32)(void *ctx, uint32_t offset, uint32_t value); };
   static uint32_t read32(void *ctx, uint32_t offset) {
     return (uint32_t)replay_read(ctx, "bar0", offset, 32); }
   static void write32(void *ctx, uint32_t offset, uint32_t value) {
     replay_write(ctx, "bar0", offset, 32, value); }
   int main(void) {
     struct replay r; struct x_ops ops = { read32, write32 };
     replay_open(&r, "refs/traces/modeset.trace");
     CHECK(x_start(&ops, &r) == 0);
     replay_finish(&r);
     return 0; }
 */

struct replay {
  FILE *file;
  const char *path; /* the path string must outlive the replay */
  unsigned long line;
  unsigned long step;
};
/* One parsed access of the slice: kind 'W', 'R', or 0 at the end; mask is
   ~0ULL when the line has no ' & 0x<mask>'; text is the line, for a message. */
struct access {
  char kind;
  unsigned width;
  char region[17];
  char text[256];
  uint64_t offset;
  uint64_t value;
  uint64_t mask;
};

/* A line of the slice that is not an access ends the program (status 2). */
static inline __attribute__((noreturn)) void replay_broken(struct replay *r) {
  fprintf(stderr, "%s:%lu: not a trace line\\n", r->path, r->line);
  exit(2);
}

/* The next access of the slice, or kind 0 when it has ended; blank lines,
   comment lines and MARK lines are passed over. */
static inline struct access replay_next(struct replay *r) {
  char buf[256];
  struct access a = { 0 };
  a.mask = ~0ULL;
  for (;;) {
    if (fgets(buf, sizeof buf, r->file) == NULL)
      return a;
    r->line += 1;
    size_t len = strlen(buf);
    if (len > 0 && buf[len - 1] == '\\n')
      buf[len - 1] = '\\0';
    else if (len == sizeof buf - 1)
      replay_broken(r);
    if (buf[0] == '\\0' || buf[0] == '#' || strncmp(buf, "MARK", 4) == 0)
      continue;
    break;
  }
  snprintf(a.text, sizeof a.text, "%s", buf);
  int n = sscanf(buf, "W%u %16[a-z0-9_]+%" SCNx64 " %" SCNx64 " & %" SCNx64,
                 &a.width, a.region, &a.offset, &a.value, &a.mask);
  if (n == 4 || n == 5) {
    a.kind = 'W';
  } else {
    n = sscanf(buf, "R%u %16[a-z0-9_]+%" SCNx64 " -> %" SCNx64, &a.width,
               a.region, &a.offset, &a.value);
    if (n != 4)
      replay_broken(r);
    a.kind = 'R';
    a.mask = ~0ULL;
  }
  if (a.width != 8u && a.width != 16u && a.width != 32u && a.width != 64u)
    replay_broken(r);
  return a;
}

/* Opens the slice for reading; line and step start at 0. A file that cannot be
   opened ends the program (status 2). */
static inline void replay_open(struct replay *r, const char *path) {
  r->file = fopen(path, "r");
  if (r->file == NULL) {
    fprintf(stderr, "%s: cannot open the trace\\n", path);
    exit(2);
  }
  r->path = path;
  r->line = 0;
  r->step = 0;
}

/* The first difference and the end of the slice: one line on stderr, exit 1. */
static inline __attribute__((noreturn)) void replay_fail(struct replay *r,
                                                         int ended,
                                                         const char *line,
                                                         const char *driver) {
  if (ended)
    fprintf(stderr, "%s: step %lu: the trace has ended but the driver did %s\\n",
            r->path, r->step + 1, driver);
  else
    fprintf(stderr,
            "%s: step %lu (line %lu): the trace has %s but the driver did %s\\n",
            r->path, r->step + 1, r->line, line, driver);
  exit(1);
}

/* The next access must be a read of the region, offset and width; the value the
   device gave is returned. */
static inline uint64_t replay_read(struct replay *r, const char *region,
                                   uint64_t offset, unsigned width) {
  struct access a = replay_next(r);
  char did[48];
  snprintf(did, sizeof did, "R%u %s+0x%" PRIx64, width, region, offset);
  if (a.kind == 0)
    replay_fail(r, 1, NULL, did);
  if (a.kind != 'R' || strcmp(a.region, region) != 0 || a.offset != offset ||
      a.width != width)
    replay_fail(r, 0, a.text, did);
  r->step += 1;
  return a.value;
}

/* The next access must be a write of the region, offset and width whose value
   equals the given one in the bits of its mask (all bits when it has none). */
static inline void replay_write(struct replay *r, const char *region,
                                uint64_t offset, unsigned width,
                                uint64_t value) {
  struct access a = replay_next(r);
  char did[64];
  snprintf(did, sizeof did, "W%u %s+0x%" PRIx64 " 0x%" PRIx64, width, region,
           offset, value);
  if (a.kind == 0)
    replay_fail(r, 1, NULL, did);
  if (a.kind != 'W' || strcmp(a.region, region) != 0 || a.offset != offset ||
      a.width != width || (a.value & a.mask) != (value & a.mask))
    replay_fail(r, 0, a.text, did);
  r->step += 1;
}

/* The slice must have no access left; closes the file. */
static inline void replay_finish(struct replay *r) {
  struct access a = replay_next(r);
  if (a.kind != 0) {
    fprintf(stderr,
            "%s: step %lu (line %lu): the driver stopped but the trace goes on "
            "with %s\\n",
            r->path, r->step + 1, r->line, a.text);
    exit(1);
  }
  fclose(r->file);
}

#endif
`;
