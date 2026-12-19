CREATE TABLE IF NOT EXISTS pf_catalog(site TEXT, shop TEXT, product TEXT, data TEXT NOT NULL, PRIMARY KEY(site,shop,product));
CREATE TABLE IF NOT EXISTS pf_orders(id TEXT PRIMARY KEY, site TEXT, shop TEXT, account TEXT, amount INTEGER, line TEXT, session TEXT UNIQUE, state TEXT DEFAULT 'pending', remote TEXT, updated INTEGER DEFAULT (unixepoch()));
