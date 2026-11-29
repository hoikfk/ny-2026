/* =============================================================================
   Новогодняя страничка — API для гостей.
   Cloudflare Worker + D1. Контракт: NY-PARTY-BRIEF.md, раздел 6.

   Правила секретности (раздел 10 брифа):
     * token и ruleId не уходят клиенту ни в одном эндпоинте, кроме /me и
       /rule/draw по собственному токену;
     * /board отдаёт только факт hasRule, без содержания правила;
     * выбор правила делает сервер, клиент на него влиять не может;
     * перевытянуть правило нельзя — /rule/draw идемпотентен.
   ========================================================================== */

const MAX_BODY = 8 * 1024; // байт, защита от мусора
const MAX_PEOPLE = 200;
const LIM = {
  name: 60,
  dish: 140,
  wants: 500,
  avoids: 500,
  hookahFlavors: 240,
  drinks: 300,
  boozePrefs: 300,
};

/* ----------------------------- CORS ----------------------------- */
// Страница живёт на GitHub Pages; локальные адреса — для проверки сценария.
const ALLOWED_EXACT = ["https://hoikfk.github.io"];
const ALLOWED_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function originAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_EXACT.includes(origin) || ALLOWED_LOCAL.test(origin);
}

function headers(origin) {
  const h = {
    "Content-Type": "application/json;charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (originAllowed(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

const json = (data, origin, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: headers(origin) });

/* --------------------------- утилиты --------------------------- */
function randomHex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const newToken = () => randomHex(16);
const newId = () => "p" + randomHex(5);

function clean(v, max) {
  if (typeof v !== "string") return "";
  // нормализуем переводы строк, убираем управляющие символы, режем длину
  return v
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

const isToken = (t) => typeof t === "string" && /^[0-9a-f]{32}$/.test(t);

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error("too_big");
  if (!text) return {};
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad_body");
  return data;
}

// Берёт поле и из строки D1 (snake_case), и из объекта, собранного в коде.
const pick = (row, snake, camel) => (row[snake] !== undefined ? row[snake] : row[camel] || "");

const shapePerson = (row, hasRule) => ({
  id: row.id,
  name: row.name,
  dish: row.dish,
  onsite: !!row.onsite,
  wants: row.wants,
  avoids: row.avoids,
  hookah: !!row.hookah,
  hookahFlavors: pick(row, "hookah_flavors", "hookahFlavors"),
  drinks: row.drinks,
  booze: !!row.booze,
  boozePrefs: pick(row, "booze_prefs", "boozePrefs"),
  extra: !!row.extra,
  hasRule: !!hasRule,
});

/* --------------------------- эндпоинты --------------------------- */

const PUBLIC_COLS = `p.id, p.name, p.dish, p.onsite, p.wants, p.avoids,
                     p.hookah, p.hookah_flavors, p.drinks, p.booze, p.booze_prefs,
                     p.extra`;

const SELF_COLS = `id, name, dish, onsite, wants, avoids,
                   hookah, hookah_flavors, drinks, booze, booze_prefs, extra`;

async function myRuleId(db, token) {
  const row = await db
    .prepare("SELECT rule_id FROM rule_slots WHERE claimed_by = ?1")
    .bind(token)
    .first();
  return row ? row.rule_id : null;
}

// GET /board -> {people:[...]}
// Токен и содержание правила наружу не уходят — только факт hasRule.
async function getBoard(db, origin) {
  const { results } = await db
    .prepare(
      `SELECT ${PUBLIC_COLS},
              EXISTS(SELECT 1 FROM rule_slots s WHERE s.claimed_by = p.token) AS has_rule
         FROM people p
        ORDER BY p.created_at ASC`
    )
    .all();
  return json({ people: (results || []).map((r) => shapePerson(r, r.has_rule)) }, origin);
}

// POST /me {token} -> {person|null, ruleId|null}
async function postMe(db, body, origin) {
  if (!isToken(body.token)) return json({ person: null, ruleId: null }, origin);
  const row = await db
    .prepare(`SELECT ${SELF_COLS} FROM people WHERE token = ?1`)
    .bind(body.token)
    .first();
  if (!row) return json({ person: null, ruleId: null }, origin);
  const ruleId = await myRuleId(db, body.token);
  return json({ person: shapePerson(row, ruleId), ruleId }, origin);
}

// POST /person {token?, name, dish, onsite, wants, avoids, hookah,
//               hookahFlavors, drinks, booze, boozePrefs, extra} -> {token, person}
async function postPerson(db, body, origin) {
  const name = clean(body.name, LIM.name);
  if (!name) return json({ error: "no_name" }, origin, 400);

  const f = {
    name,
    dish: clean(body.dish, LIM.dish),
    onsite: body.onsite ? 1 : 0,
    wants: clean(body.wants, LIM.wants),
    avoids: clean(body.avoids, LIM.avoids),
    hookah: body.hookah ? 1 : 0,
    hookahFlavors: clean(body.hookahFlavors, LIM.hookahFlavors),
    drinks: clean(body.drinks, LIM.drinks),
    booze: body.booze ? 1 : 0,
    boozePrefs: clean(body.boozePrefs, LIM.boozePrefs),
    extra: body.extra ? 1 : 0,
  };
  const args = [
    f.name, f.dish, f.onsite, f.wants, f.avoids,
    f.hookah, f.hookahFlavors, f.drinks, f.booze, f.boozePrefs, f.extra,
  ];

  // известный токен -> обновляем свою запись
  if (isToken(body.token)) {
    const existing = await db
      .prepare("SELECT id FROM people WHERE token = ?1")
      .bind(body.token)
      .first();
    if (existing) {
      await db
        .prepare(
          `UPDATE people
              SET name=?2, dish=?3, onsite=?4, wants=?5, avoids=?6,
                  hookah=?7, hookah_flavors=?8, drinks=?9, booze=?10,
                  booze_prefs=?11, extra=?12
            WHERE token=?1`
        )
        .bind(body.token, ...args)
        .run();
      const ruleId = await myRuleId(db, body.token);
      return json(
        { token: body.token, person: shapePerson({ id: existing.id, ...f }, ruleId) },
        origin
      );
    }
    // токен неизвестен (протух) -> создаём нового человека
  }

  const count = await db.prepare("SELECT COUNT(*) AS n FROM people").first();
  if (count && count.n >= MAX_PEOPLE) return json({ error: "too_many" }, origin, 429);

  const id = newId();
  const token = newToken();
  await db
    .prepare(
      `INSERT INTO people (id, token, name, dish, onsite, wants, avoids,
                           hookah, hookah_flavors, drinks, booze, booze_prefs,
                           extra, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
    )
    .bind(id, token, ...args, Date.now())
    .run();

  return json({ token, person: shapePerson({ id, ...f }, null) }, origin);
}

// POST /person/remove {token} -> {ok:true}
// Слот правила сознательно НЕ освобождаем: иначе «убрать себя» и отметиться
// заново превратилось бы в перевытягивание правила.
async function postRemove(db, body, origin) {
  if (isToken(body.token)) {
    await db.prepare("DELETE FROM people WHERE token = ?1").bind(body.token).run();
  }
  return json({ ok: true }, origin);
}

// POST /rule/draw {token} -> {ruleId} | {error:"no_person"}
async function postDraw(db, body, origin) {
  if (!isToken(body.token)) return json({ error: "no_person" }, origin);

  const person = await db
    .prepare("SELECT id FROM people WHERE token = ?1")
    .bind(body.token)
    .first();
  if (!person) return json({ error: "no_person" }, origin);

  // идемпотентность: уже тянул — отдаём то же самое
  const already = await myRuleId(db, body.token);
  if (already) return json({ ruleId: already }, origin);

  // Один SQL-оператор = атомарная операция в D1.
  //
  // Пул разложен на круги по 15 слотов, и в каждом круге каждое правило
  // встречается РОВНО один раз. Берём случайный свободный слот из самого
  // младшего круга, в котором ещё есть свободные: пока не исчерпан первый
  // круг, разные слоты = разные правила, поэтому двум людям одно и то же
  // правило не достанется даже при одновременных запросах.
  //   ORDER BY cycle ASC — «сначала добей круг 1»;
  //   AND claimed_by IS NULL в WHERE — слот забирается атомарно,
  //   гонку проигравший получит 0 изменённых строк и пойдёт на новый круг
  //   цикла for.
  // Повтор возможен только когда гостей больше, чем правил в пуле (15).
  const claim = `UPDATE rule_slots
                    SET claimed_by = ?1
                  WHERE seq = (
                          SELECT seq FROM rule_slots
                           WHERE claimed_by IS NULL
                           ORDER BY cycle ASC, RANDOM() LIMIT 1
                        )
                    AND claimed_by IS NULL
                 RETURNING rule_id`;

  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await db.prepare(claim).bind(body.token).first();
    if (res && res.rule_id) return json({ ruleId: res.rule_id }, origin);

    // либо гонка за тот же слот, либо слоты кончились
    const mine = await myRuleId(db, body.token);
    if (mine) return json({ ruleId: mine }, origin);

    const free = await db
      .prepare("SELECT COUNT(*) AS n FROM rule_slots WHERE claimed_by IS NULL")
      .first();
    if (!free || free.n === 0) return json({ error: "pool_empty" }, origin, 503);
  }
  return json({ error: "busy" }, origin, 503);
}

/* ----------------------------- роутер ----------------------------- */
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      const h = headers(origin);
      h["Access-Control-Allow-Methods"] = "GET,POST,OPTIONS";
      h["Access-Control-Allow-Headers"] = "Content-Type";
      h["Access-Control-Max-Age"] = "86400";
      return new Response(null, { status: 204, headers: h });
    }

    const db = env.DB;

    try {
      if (path === "/") return json({ ok: true, service: "ny-2026-api" }, origin);
      if (path === "/board" && request.method === "GET") return getBoard(db, origin);

      if (request.method === "POST") {
        const body = await readBody(request);
        if (path === "/me") return postMe(db, body, origin);
        if (path === "/person") return postPerson(db, body, origin);
        if (path === "/person/remove") return postRemove(db, body, origin);
        if (path === "/rule/draw") return postDraw(db, body, origin);
      }

      return json({ error: "not_found" }, origin, 404);
    } catch (e) {
      const code = e && e.message === "too_big" ? 413 : 400;
      return json({ error: "bad_request" }, origin, code);
    }
  },
};
