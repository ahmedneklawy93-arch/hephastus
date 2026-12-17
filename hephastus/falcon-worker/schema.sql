-- Falcon Enterprise on Cloudflare (free plan): the app's data and its own files.
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
-- One row per document. data is JSON text; NULL marks a deletion (so phones hear about it).
CREATE TABLE IF NOT EXISTS docs (epoch TEXT NOT NULL, path TEXT NOT NULL, data TEXT, rev INTEGER NOT NULL, PRIMARY KEY (epoch, path));
CREATE INDEX IF NOT EXISTS docs_rev ON docs (epoch, rev);
-- The app's pages, in pieces. app is an upload id; meta 'app' names the live one.
CREATE TABLE IF NOT EXISTS files (app TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (app, path, n));
CREATE TABLE IF NOT EXISTS failed_logins (t INTEGER NOT NULL);
