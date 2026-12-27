/** Private coordinator schema. All release and example references are registration scoped. */
export const learningSchema = `
CREATE TABLE IF NOT EXISTS learning_tools (
  tool TEXT PRIMARY KEY,
  compat TEXT NOT NULL,
  zero_release TEXT NOT NULL,
  head TEXT NOT NULL,
  threshold INTEGER NOT NULL CHECK (threshold > 0),
  generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
  pause_reason TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS learning_demos (
  seq INTEGER PRIMARY KEY,
  tool TEXT NOT NULL REFERENCES learning_tools(tool),
  assignment TEXT NOT NULL,
  compat TEXT NOT NULL,
  payload TEXT,
  metadata TEXT,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  UNIQUE (tool, assignment)
) STRICT;
CREATE INDEX IF NOT EXISTS learning_demos_queue ON learning_demos(tool, compat, seq)
  WHERE payload IS NOT NULL;
CREATE INDEX IF NOT EXISTS learning_demos_expiry ON learning_demos(expires_at)
  WHERE payload IS NOT NULL;

CREATE TABLE IF NOT EXISTS learning_releases (
  tool TEXT NOT NULL REFERENCES learning_tools(tool),
  id TEXT NOT NULL,
  compat TEXT NOT NULL,
  parent TEXT,
  batches INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('clean', 'quarantined', 'discarded')),
  PRIMARY KEY (tool, id),
  FOREIGN KEY (tool, parent) REFERENCES learning_releases(tool, id)
) STRICT;
CREATE INDEX IF NOT EXISTS learning_release_parents ON learning_releases(tool, parent);

CREATE TABLE IF NOT EXISTS learning_release_inputs (
  tool TEXT NOT NULL,
  release TEXT NOT NULL,
  assignment TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new', 'replay', 'gepa')),
  PRIMARY KEY (tool, release, assignment),
  FOREIGN KEY (tool, release) REFERENCES learning_releases(tool, id),
  FOREIGN KEY (tool, assignment) REFERENCES learning_demos(tool, assignment)
) STRICT;
CREATE INDEX IF NOT EXISTS learning_release_input_assignment
  ON learning_release_inputs(tool, assignment);

CREATE TABLE IF NOT EXISTS learning_batches (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  tool TEXT NOT NULL REFERENCES learning_tools(tool),
  state TEXT NOT NULL CHECK (state IN ('reserved', 'active', 'retry', 'paused')),
  attempt_id TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  parent TEXT,
  generation INTEGER,
  replay TEXT,
  due_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tool, id),
  FOREIGN KEY (tool, parent) REFERENCES learning_releases(tool, id)
) STRICT;
CREATE INDEX IF NOT EXISTS learning_batch_order ON learning_batches(tool, seq);
CREATE UNIQUE INDEX IF NOT EXISTS learning_batch_active ON learning_batches(tool)
  WHERE state = 'active';

CREATE TABLE IF NOT EXISTS learning_reservations (
  tool TEXT NOT NULL,
  batch TEXT NOT NULL,
  assignment TEXT NOT NULL,
  PRIMARY KEY (tool, assignment),
  FOREIGN KEY (tool, batch) REFERENCES learning_batches(tool, id) ON DELETE CASCADE,
  FOREIGN KEY (tool, assignment) REFERENCES learning_demos(tool, assignment)
) STRICT;
CREATE INDEX IF NOT EXISTS learning_reservation_batch ON learning_reservations(tool, batch);

CREATE TABLE IF NOT EXISTS learning_gepa (
  seq INTEGER PRIMARY KEY,
  tool TEXT NOT NULL,
  interval_head TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'active', 'closed')),
  job_id TEXT UNIQUE,
  parent TEXT,
  generation INTEGER,
  category TEXT,
  examples TEXT,
  due_at INTEGER,
  UNIQUE (tool, interval_head),
  FOREIGN KEY (tool, interval_head) REFERENCES learning_releases(tool, id),
  FOREIGN KEY (tool, parent) REFERENCES learning_releases(tool, id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS learning_gepa_active ON learning_gepa(tool)
  WHERE state = 'active';
`;
