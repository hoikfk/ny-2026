-- Новогодняя страничка: схема D1
--
-- people: гости. token — личный секрет, НИКОГДА не уходит в /board.
-- wants / avoids — две отдельные колонки: на странице это два столбика
--   «хочу» и «не хочу», смешивать их в одно поле неудобно читать.
-- drinks — что человек будет пить вообще (сок, компот, кола).
-- booze / booze_prefs — отдельно алкоголь, внутри раздела «напитки».
-- extra — «кое-что поинтереснее». Отдаётся в /board пофамильно:
--   хозяин решил, что компания своя и скрывать нечего. Страница при этом
--   закрыта от поисковиков (noindex) и доступна только по ссылке.
CREATE TABLE IF NOT EXISTS people (
  id             TEXT PRIMARY KEY,
  token          TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  dish           TEXT NOT NULL DEFAULT '',
  onsite         INTEGER NOT NULL DEFAULT 0,
  wants          TEXT NOT NULL DEFAULT '',
  avoids         TEXT NOT NULL DEFAULT '',
  hookah         INTEGER NOT NULL DEFAULT 0,
  hookah_flavors TEXT NOT NULL DEFAULT '',
  drinks         TEXT NOT NULL DEFAULT '',
  booze          INTEGER NOT NULL DEFAULT 0,
  booze_prefs    TEXT NOT NULL DEFAULT '',
  extra          INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_people_created ON people(created_at);

-- rule_slots: пул правил, разложенный на "круги" (cycle).
-- Пока в круге есть свободные слоты, правила не повторяются.
-- claimed_by UNIQUE => один человек физически не может занять два слота.
-- ВАЖНО: эту таблицу не пересоздавать — rule_id совпадают с id в
-- secret-rules.json, а выданные правила хранятся именно здесь.
CREATE TABLE IF NOT EXISTS rule_slots (
  seq        INTEGER PRIMARY KEY,
  cycle      INTEGER NOT NULL,
  rule_id    TEXT NOT NULL,
  claimed_by TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_slots_free ON rule_slots(cycle, claimed_by);
