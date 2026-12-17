// Use REAL for millisecond timestamps and byte counts. The default driver reads INTEGER as int32.
// Fork tables are independent of upstream migration numbers.
// Run after the upstream migrations, including on an existing v2 database.
export const schema = `
CREATE TABLE IF NOT EXISTS chix_settings(
  instance INTEGER PRIMARY KEY, config TEXT NOT NULL, secrets TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chix_state(
  instance INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(instance,key));
CREATE TABLE IF NOT EXISTS chix_cache(
  instance INTEGER NOT NULL, key TEXT NOT NULL, time REAL NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(instance,key));
CREATE TABLE IF NOT EXISTS chix_history(
  id INTEGER PRIMARY KEY, instance INTEGER NOT NULL, item INTEGER NOT NULL,
  title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, time REAL NOT NULL,
  detail TEXT NOT NULL, previous INTEGER, target INTEGER, saved REAL, payload TEXT);
CREATE INDEX IF NOT EXISTS chix_recent ON chix_history(instance,kind,time);
CREATE INDEX IF NOT EXISTS chix_item ON chix_history(instance,item,kind,id);
CREATE TABLE IF NOT EXISTS chix_versions(
  id INTEGER PRIMARY KEY, instance INTEGER NOT NULL, identity TEXT NOT NULL, media TEXT NOT NULL,
  file INTEGER NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL, flags TEXT NOT NULL,
  ext TEXT NOT NULL, digest TEXT NOT NULL, bytes REAL NOT NULL, time REAL NOT NULL,
  origin TEXT NOT NULL DEFAULT 'unknown', sync TEXT NOT NULL DEFAULT 'unknown', pinned INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS chix_versions_identity ON chix_versions(instance,identity,id);
CREATE INDEX IF NOT EXISTS chix_versions_digest ON chix_versions(digest);
CREATE TABLE IF NOT EXISTS chix_media(
  instance INTEGER NOT NULL, identity TEXT NOT NULL, current TEXT NOT NULL, previous TEXT,
  since REAL NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(instance,identity));
CREATE TABLE IF NOT EXISTS chix_events(
  instance INTEGER NOT NULL, fingerprint TEXT NOT NULL, item INTEGER NOT NULL,
  time REAL NOT NULL, PRIMARY KEY(instance,fingerprint));
`;
