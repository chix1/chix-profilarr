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
-- Subtitle Protection was removed. Drop its catalog tables; files on disk are never touched.
DROP INDEX IF EXISTS chix_versions_identity;
DROP INDEX IF EXISTS chix_versions_digest;
DROP TABLE IF EXISTS chix_versions;
DROP TABLE IF EXISTS chix_media;
DROP TABLE IF EXISTS chix_events;
`;
