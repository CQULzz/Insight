-- Each immutable event is an authenticated, encrypted chunk. No plaintext titles, questions or PDF content.
CREATE TABLE IF NOT EXISTS pl_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  closed INTEGER NOT NULL DEFAULT 0,
  allocated INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO pl_meta(id) VALUES(1);
CREATE TABLE IF NOT EXISTS pl_events (
  seq INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  uid TEXT NOT NULL,
  payload TEXT NOT NULL,
  UNIQUE(owner,uid)
);
CREATE TRIGGER IF NOT EXISTS pl_account AFTER INSERT ON pl_events
BEGIN
  UPDATE pl_meta SET allocated=allocated+length(NEW.payload)+256 WHERE id=1;
END;
CREATE TABLE IF NOT EXISTS pl_vaults (
  owner TEXT PRIMARY KEY,
  anchor TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pl_sessions (
  hash TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  login TEXT NOT NULL,
  expires INTEGER NOT NULL
);
