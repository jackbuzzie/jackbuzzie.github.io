-- Tables in the "jackbuzzie" D1 database used by Drive (the "blocked" word list is shared with the quizzes).
CREATE TABLE IF NOT EXISTS drive_race (key TEXT PRIMARY KEY, name TEXT NOT NULL, time REAL NOT NULL, date INTEGER NOT NULL, traffic INTEGER NOT NULL DEFAULT 1, race TEXT NOT NULL DEFAULT 'comenarra');
CREATE TABLE IF NOT EXISTS drive_hits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, date INTEGER NOT NULL);
