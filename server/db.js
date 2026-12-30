// SQLite via Node's built-in node:sqlite (no native build step needed)
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'tripsplit.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`);

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vipps_sub   TEXT UNIQUE,
  name        TEXT NOT NULL,
  nickname    TEXT,
  phone       TEXT,
  email       TEXT,
  color       TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trips (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  emoji       TEXT DEFAULT '✈️',
  currency    TEXT NOT NULL DEFAULT 'NOK',
  rate_nok    REAL,                 -- 1 unit of trip currency = rate_nok NOK
  budget      INTEGER,              -- minor units (x100)
  start_date  TEXT,
  end_date    TEXT,
  invite_code TEXT UNIQUE NOT NULL,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS members (
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT DEFAULT 'member',
  joined_at   TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (trip_id, user_id)
);
CREATE TABLE IF NOT EXISTS bills (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  place       TEXT,
  category    TEXT DEFAULT 'food',
  paid_by     INTEGER NOT NULL REFERENCES users(id),
  bill_at     TEXT NOT NULL,        -- 'YYYY-MM-DDTHH:MM'
  total       INTEGER NOT NULL,     -- minor units; what was actually paid
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS bill_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id     INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  name_th     TEXT,
  price       INTEGER NOT NULL,     -- minor units, line total
  sort        INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS item_shares (
  item_id     INTEGER NOT NULL REFERENCES bill_items(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_user   INTEGER NOT NULL REFERENCES users(id),
  to_user     INTEGER NOT NULL REFERENCES users(id),
  amount      INTEGER NOT NULL,     -- minor units, trip currency
  note        TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS plans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,        -- 'YYYY-MM-DD'
  time        TEXT,                 -- 'HH:MM'
  title       TEXT NOT NULL,
  note        TEXT,
  est_cost    INTEGER,              -- minor units
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bills_trip ON bills(trip_id);
CREATE INDEX IF NOT EXISTS idx_items_bill ON bill_items(bill_id);
CREATE INDEX IF NOT EXISTS idx_pay_trip ON payments(trip_id);
CREATE INDEX IF NOT EXISTS idx_plans_trip ON plans(trip_id);
CREATE TABLE IF NOT EXISTS shopping (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  qty         TEXT,
  store       TEXT,
  note        TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  done_by     INTEGER REFERENCES users(id),
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shop_trip ON shopping(trip_id);
CREATE TABLE IF NOT EXISTS bill_photos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id     INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  file        TEXT NOT NULL,        -- filename inside PHOTO_DIR
  sort        INTEGER DEFAULT 0,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_photos_bill ON bill_photos(bill_id);
`);

// migrations (additive only — old rows keep working)
const addCols = (table, defs) => {
  const have = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  for (const [name, def] of Object.entries(defs)) if (!have.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
};
addCols('shopping', { price: 'INTEGER' });   // optional estimated/actual price, minor units
addCols('users', { lang: 'TEXT' });
addCols('users', { deleted_at: 'TEXT' });   // set when an account with shared bills was removed (row kept, personal data wiped)
addCols('users', { is_admin: 'INTEGER DEFAULT 0' });   // backoffice at /admin; set by hand in the DB, no UI grants it
// phone + PIN login. Kept apart from users.phone (the Vipps number), so editing that never changes who can log in.
db.exec(`
CREATE TABLE IF NOT EXISTS pins (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone       TEXT UNIQUE NOT NULL,             -- normalised
  hash        TEXT NOT NULL                     -- scrypt: '<salt hex>:<key hex>'
);
`);
// extra logins linked to one user (e.g. Vipps linked to a Google account). users.vipps_sub stays the first login.
db.exec(`
CREATE TABLE IF NOT EXISTS identities (
  sub         TEXT PRIMARY KEY,                 -- '<provider>:<sub>'
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT DEFAULT (datetime('now'))
);`);
addCols('item_shares', { amount: 'INTEGER' }); // fixed amount for this person on this item (NULL = share of the rest)
addCols('trips', {
  kind: "TEXT DEFAULT 'trip'",        // trip | home | group
  archived: 'INTEGER DEFAULT 0',
});
addCols('bills', {
  split_mode: "TEXT DEFAULT 'items'", // items | equal | shares | percent | exact
  split_json: 'TEXT',                 // config for the split mode (see split.js shareFor)
  payers_json: 'TEXT',                // {userId: minor} when several people paid
  orig_currency: 'TEXT',              // bill entered in another currency …
  orig_total: 'INTEGER',              // … this much, converted with
  fx: 'REAL',                         // 1 orig unit = fx group-currency units
  recurring_id: 'INTEGER',
  claim_open: 'INTEGER DEFAULT 0',    // 1 = people still pick their own items
  scan_id: 'INTEGER',
  updated_at: 'TEXT',
});

db.exec(`
CREATE TABLE IF NOT EXISTS recurring (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  category    TEXT DEFAULT 'home',
  total       INTEGER NOT NULL,
  paid_by     INTEGER NOT NULL REFERENCES users(id),
  split_mode  TEXT DEFAULT 'equal',
  split_json  TEXT,
  every       TEXT NOT NULL DEFAULT 'month',   -- month | week
  next_date   TEXT NOT NULL,                   -- 'YYYY-MM-DD' of the next bill
  active      INTEGER DEFAULT 1,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id     INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  text        TEXT NOT NULL,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id),
  kind        TEXT NOT NULL,
  ref_id      INTEGER,
  text        TEXT,
  amount      INTEGER,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint    TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
-- translation memory: what people saved as the translation of a receipt line, per language
CREATE TABLE IF NOT EXISTS tr_memory (
  src         TEXT NOT NULL,
  lang        TEXT NOT NULL,
  text        TEXT NOT NULL,
  hits        INTEGER DEFAULT 1,
  updated_at  TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (src, lang)
);
-- every scan: OCR text, what the reader found and what people finally saved (training data for later)
CREATE TABLE IF NOT EXISTS scan_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id),
  engine      TEXT,
  ms          INTEGER,
  ocr         TEXT,
  result      TEXT,
  final       TEXT,
  bill_id     INTEGER,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_trip ON recurring(trip_id);
CREATE INDEX IF NOT EXISTS idx_com_bill ON comments(bill_id);
CREATE INDEX IF NOT EXISTS idx_act_trip ON activity(trip_id, id);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subs(user_id);
`);

// Tiny helper so routes read nicely
const q = {
  get: (sql, ...p) => db.prepare(sql).get(...p),
  all: (sql, ...p) => db.prepare(sql).all(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
  tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};

// Receipt photos live next to the database (same Docker volume → included in backups)
const PHOTO_DIR = path.join(path.dirname(DB_PATH), 'photos');
fs.mkdirSync(PHOTO_DIR, { recursive: true });

module.exports = { db, q, PHOTO_DIR };
