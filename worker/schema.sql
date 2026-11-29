-- Новогодняя страничка: схема D1
-- people: гости. token — личный секрет, НИКОГДА не уходит в /board.
-- extra = «кое-что поинтереснее». Пофамильно наружу НЕ отдаётся: /board
-- возвращает только счётчик. Страница публичная, имена тут светить нельзя.
CREATE TABLE IF NOT EXISTS people (
  id             TEXT PRIMARY KEY,
  token          TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  dish           TEXT NOT NULL DEFAULT '',
  onsite         INTEGER NOT NULL DEFAULT 0,
  prefs          TEXT NOT NULL DEFAULT '',
  hookah         INTEGER NOT NULL DEFAULT 0,
  hookah_flavors TEXT NOT NULL DEFAULT '',
  booze          INTEGER NOT NULL DEFAULT 0,
  booze_prefs    TEXT NOT NULL DEFAULT '',
  extra          INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_people_created ON people(created_at);

-- rule_slots: пул правил, разложенный на "круги" (cycle).
-- Пока в круге есть свободные слоты, правила не повторяются.
-- claimed_by UNIQUE => один человек физически не может занять два слота.
CREATE TABLE IF NOT EXISTS rule_slots (
  seq        INTEGER PRIMARY KEY,
  cycle      INTEGER NOT NULL,
  rule_id    TEXT NOT NULL,
  claimed_by TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_slots_free ON rule_slots(cycle, claimed_by);
