-- All the relay knows. "data" is encrypted on the phones, and the key is only in the invitation link.
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  auth TEXT NOT NULL,           -- SHA-256 of the password that comes from the link
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  seen INTEGER NOT NULL,        -- the day somebody last opened it, to delete what nobody uses
  gone INTEGER                  -- the day it was deleted
);
CREATE TABLE IF NOT EXISTS photos (room TEXT NOT NULL, id INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (room, id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS devices (
  room TEXT NOT NULL,
  id TEXT NOT NULL,
  member INTEGER NOT NULL,      -- a number in the group, not a name
  off TEXT NOT NULL,            -- what this device does not want to hear about
  push TEXT NOT NULL,           -- the address at Apple, Google, Mozilla or Microsoft
  PRIMARY KEY (room, id)
) WITHOUT ROWID;
-- Free readings of receipts on the web page. Only the current month is kept.
CREATE TABLE IF NOT EXISTS scans (room TEXT NOT NULL, member INTEGER NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (room, member)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
