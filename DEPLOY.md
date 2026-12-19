# Деплой backend (plaza-api)

Инструкция для развёртывания API на Render + Neon — той связке, что уже
используется. Всё, что ниже, выполняется из этого репозитория
(`plaza-api`). Фронтенд деплоится отдельно, см. `plaza-web/DEPLOY.md`.

Порядок операций жёсткий: **БД → миграции → API → фронтенд**. API стартует
даже при недоступной БД (`GET /health/db` отдаст 503), поэтому «сервис
поднялся» не значит «всё работает» — после деплоя проверяйте `/health/db`.

---

## 1. База данных (Neon)

1. Создайте проект в [neon.tech](https://neon.tech), регион — ближайший к
   региону Render-сервиса.
2. Скопируйте **Pooled connection string** (в нём уже есть
   `?sslmode=require`). Отдельный `DIRECT_URL` не нужен: приложение
   использует `@prisma/adapter-pg` с одной строкой подключения и для
   миграций, и для рантайма.
3. Эта строка пойдёт в `DATABASE_URL`.

Бэкапы: на бесплатном тарифе Neon хранит историю ~7 дней (point-in-time
restore). Для продакшена включите платный тариф — иначе восстановить
данные после ошибочной миграции будет нечем.

## 2. Переменные окружения

Полный список с описаниями — в `.env.example` и в таблице README. Минимум,
без которого приложение не стартует:

| Переменная          | Значение для продакшена                                              |
| ------------------- | -------------------------------------------------------------------- |
| `NODE_ENV`          | `production`                                                         |
| `PORT`              | Render подставляет сам; не задавайте вручную                         |
| `DATABASE_URL`      | pooled-строка из Neon                                                |
| `JWT_ACCESS_SECRET` | ≥32 случайных символа: `openssl rand -base64 48`                     |
| `JWT_ISSUER`        | `euro-plaza-backend`                                                 |
| `JWT_AUDIENCE`      | `euro-plaza-frontend`                                                |
| `CORS_ORIGIN`       | **точный** origin фронтенда, например `https://plaza.example.com`    |
| `SWAGGER_ENABLED`   | `false`                                                              |
| `LOG_LEVEL`         | `log`                                                                |
| `COOKIE_SAMESITE`   | `lax` или `none` — см. ниже                                          |
| `COOKIE_DOMAIN`     | **обязательно**, если API и фронтенд на разных поддоменах — см. ниже |

Необязательные, для ассистента владельца:

| Переменная           | Значение                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `ANTHROPIC_API_KEY`  | ключ Claude API; без него `/assistant/*` отвечает 503                                      |
| `ELEVENLABS_API_KEY` | ключ ElevenLabs с правами Text to Speech и Speech to Text; без него не работает только голос |

Голос, модели и язык по умолчанию (`ELEVENLABS_VOICE_ID`, `ELEVENLABS_TTS_MODEL`,
`ELEVENLABS_STT_MODEL`) менять не нужно — см. `.env.example`.

Отдельно про три пункта, на которых ломается чаще всего:

- **`CORS_ORIGIN`.** Пустое значение отключает CORS полностью — браузер
  тогда режет каждый запрос фронтенда ещё до попадания в роуты, и в UI это
  выглядит как «всё грузится вечно / пустые списки», а не как ошибка. Origin
  указывается без завершающего слэша и с тем же протоколом, что в адресной
  строке. Несколько origin — через запятую.
- **`JWT_ACCESS_SECRET`.** Смена секрета мгновенно инвалидирует все выданные
  access-токены: все пользователи будут разлогинены. Это нормальная реакция
  на утечку, но не делайте этого «заодно» с обычным релизом.
- **`COOKIE_SAMESITE`.** Refresh-токен живёт в cookie. При `lax` (значение
  по умолчанию) браузер вернёт эту cookie только если фронтенд и API
  находятся в пределах одного регистрируемого домена — `app.example.com` и
  `api.example.com` подходят, `plaza.vercel.app` и `plaza-api.onrender.com`
  **нет**. Во втором случае симптом коварный: вход проходит, а через 15
  минут (TTL access-токена) пользователя молча выбрасывает на логин, потому
  что `/auth/refresh` не получает cookie. Лечение — либо посадить оба
  сервиса на поддомены одного домена (предпочтительно), либо выставить
  `COOKIE_SAMESITE=none`; во втором случае оба сервиса обязаны работать по
  HTTPS. Защиту от CSRF это не ослабляет: она построена на отдельной паре
  cookie + заголовок, а не на SameSite.
- **`COOKIE_DOMAIN`.** Отдельная и **обязательная** настройка, даже если вы
  уже сделали «предпочтительный» вариант выше (api.example.com +
  app.example.com на одном домене). Без неё у cookie вообще нет атрибута
  `Domain` — она host-only, видна **только** хосту, который её выставил
  (`api.example.com`), а не соседним поддоменам. `SameSite=Lax` тут не
  спасает: он лишь разрешает браузеру ОТПРАВИТЬ cookie при обычном
  cross-site запросе, но не делает cookie видимой на другом хосте через
  `document.cookie`. А именно так фронтенд читает `csrf_token` (через
  скрытый iframe/страницу на своём же пути `/auth/csrf-bridge`) — без
  `COOKIE_DOMAIN` это чтение всегда возвращает пусто, `/auth/refresh`
  получает пустой `X-CSRF-Token`, отвечает 403, и пользователя молча
  разлогинивает при каждом обновлении страницы (access-токен живёт только
  в памяти браузера). Значение — домен с ведущей точкой или без (браузеры
  трактуют одинаково), например `COOKIE_DOMAIN=.example.com` — тогда cookie
  видна на `api.example.com`, `app.example.com` и любом другом поддомене.

### Вложения (attachments)

По умолчанию `STORAGE_DRIVER=local`, то есть файлы пишутся на диск
контейнера. **На Render это означает потерю всех вложений при каждом
редеплое** — файловая система эфемерна. Для продакшена обязательно:

```
STORAGE_DRIVER=s3
S3_ENDPOINT=...            # для AWS S3 можно не задавать
S3_REGION=...
S3_BUCKET=...
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_FORCE_PATH_STYLE=true   # для MinIO / Supabase Storage
```

Бакет должен быть приватным: файлы отдаются только через
`GET /projects/:id/attachments/:id/download` с проверкой прав.

## 3. Сервис на Render

Тип — **Web Service**, окружение Node, регион рядом с Neon.

```
Build Command:  npm ci && npm run build
Start Command:  npm run start:prod
Health Check Path: /health
```

Замечания:

- `npm ci` запускает `postinstall: prisma generate` — клиент Prisma
  генерируется в `src/generated/prisma/` и в репозиторий не коммитится, так
  что без этого шага сборка упадёт.
- Node 24+ (задайте `NODE_VERSION=24` в переменных окружения, если Render
  предлагает более старый).
- Health check: `/health` — только «жив ли процесс», в БД он **не ходит**.
  Это важно для стоимости: Render опрашивает путь каждые несколько секунд,
  а запрос к Neon на каждый опрос не даёт базе уснуть (autosuspend) — так
  compute работал круглосуточно. Проверка БД — отдельный `/health/db`;
  вызывайте его руками, не ставьте на таймер и во внешние мониторинги.

## 4. Миграции

Миграции **не запускаются автоматически** при старте приложения — это
осознанно: два инстанса, стартующих одновременно, мигрировали бы БД
параллельно.

Перед первым запуском и при каждом релизе, где в `prisma/migrations/`
появились новые папки:

```bash
DATABASE_URL="<pooled-строка-из-Neon>" npx prisma migrate deploy
```

Запускать локально (с прод-строкой в переменной окружения) либо через
Render Shell. Никогда не используйте `prisma db push` и `migrate dev`
против продакшена — только `migrate deploy`.

Релиз «кассир и две кассы» содержит две миграции, которые нужно
накатить именно двумя шагами — `migrate deploy` делает это сам, по
порядку:

- `20261004100000_cashier_role` — добавляет значение `CASHIER` в enum
  ролей. Отдельной миграцией намеренно: PostgreSQL не даёт использовать
  новое значение enum в той же транзакции, где его добавили.
- `20261004100100_cash_accounts` — разрешает `projectId` для кассира и
  добавляет колонку `FinancialTransaction.account` (`CASH` / `BANK`) со
  значением по умолчанию `CASH`. **Все существующие операции станут
  «Наличными»** — если часть исторических денег на самом деле лежит в
  банке, остаток банка начнётся с нуля и его нужно завести отдельным
  приходом на «Банковский счёт».

Обе обратно совместимы со старым кодом API (новая колонка имеет default,
новое значение enum старый код просто не встречает).

**Перед деплоем проверьте, нет ли в базе операций в долларах** — USD
убран из интерфейса, и такие остатки перестанут быть видны:

```sql
SELECT currency, count(*), sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END)
FROM "FinancialTransaction" GROUP BY currency;
```

Если строка `USD` есть и сумма не ноль — эти деньги нужно перевести в
сумы операциями (расход в USD → приход в UZS) до релиза, пока интерфейс
ещё умеет USD.

Текущий релиз содержит миграцию `20260923120000_writeoff_optional_floor`
(списание материала на блок целиком, без этажа). Она обратно совместима:
делает `StockWriteOff.floorId` необязательным, существующие строки не
меняет. Откат (если понадобится) — только при отсутствии списаний с
`floorId IS NULL`:

```sql
ALTER TABLE "StockWriteOff" DROP CONSTRAINT "StockWriteOff_floor_snapshot_consistency_check";
ALTER TABLE "StockWriteOff" DROP CONSTRAINT "StockWriteOff_projectId_blockId_fkey";
ALTER TABLE "StockWriteOff" ALTER COLUMN "floorId" SET NOT NULL;
ALTER TABLE "StockWriteOff" ALTER COLUMN "floorLabelSnapshot" SET NOT NULL;
```

## 5. Проекты и пользователи

Самостоятельной регистрации нет и эндпоинта создания проекта или
пользователя нет тоже (ADR 0014). Всё заводится через один и тот же
операторский CLI, который **обязан** работать из собранного `dist/`
(ADR 0015) — и, в отличие от `prisma/seed.ts`, прекрасно работает при
`NODE_ENV=production`, это и есть его назначение:

```bash
npm run build

# Проект и первые учётные записи:
npm run provision -- create-project --name "Euro Plaza" --code euro-plaza

CREATE_USER_PASSWORD='длинная случайная фраза' \
  npm run provision -- create-user \
  --role OWNER --email owner@example.com --name "Имя Фамилия"

CREATE_USER_PASSWORD='другая случайная фраза' \
  npm run provision -- create-user \
  --role PROJECT_MANAGER --email manager@example.com --name "Имя Фамилия" \
  --project euro-plaza

# Сотрудники, которые ведут только кассу (их может быть сколько угодно
# на проект; у каждого свой логин и пароль):
CREATE_USER_PASSWORD='ещё одна фраза' \
  npm run provision -- create-user \
  --role CASHIER --email kassa1@example.com --name "Имя Фамилия" \
  --project euro-plaza

# Изменить роль/проект уже существующего пользователя — set-role/assign-manager:
npm run provision -- set-role --user someone@example.com --role ACCOUNTANT

# Полная справка:
npm run provision -- --help
```

`create-user` — единственный production-safe способ создать первую
учётную запись (`prisma/seed.ts` отказывается работать при
`NODE_ENV=production`, и это осталось так же). Пароль читается **только**
из переменной окружения `CREATE_USER_PASSWORD` — никогда не передаётся
флагом, чтобы не остаться в истории shell — и нигде не логируется. Минимум
12 символов. Для `PROJECT_MANAGER` обязателен `--project`; назначение
вытесняет текущего активного менеджера этого проекта, как и
`assign-manager`.

Пароли пользователь меняет сам в разделе «Профиль».

### Роли Evro Plaza (октябрь 2026)

| Роль | Доступ |
| --- | --- |
| `PROJECT_MANAGER` | полный доступ на всё (чтение и запись) в своём проекте |
| `ACCOUNTANT` | полный доступ ко всем проектам, только просмотр |
| `OWNER` | чтение и запись, но в интерфейсе остаются только Главная, Касса, Поставщики, Закупки, История, Объекты |
| `DEVELOPER` | чтение и запись во всех проектах |
| `CASHIER` | **убрана**: создать или назначить нельзя |

Распределение на Neon: Одиль — `PROJECT_MANAGER`, Фирдавс — `OWNER`,
Парвиз — `ACCOUNTANT`, Даня — `DEVELOPER`. `DATABASE_URL` в окружении
должен указывать на Neon; пароли — только через `CREATE_USER_PASSWORD`.

```bash
npm run build

# Кто сейчас кассир (их надо переназначить до или вместе с остальным):
#   SELECT email FROM "User" WHERE role = 'CASHIER';

npm run provision -- set-role --user <email Одиля>    --role PROJECT_MANAGER --project <код проекта>
npm run provision -- set-role --user <email Фирдавса> --role OWNER
npm run provision -- set-role --user parvizaka@gmail.com --role ACCOUNTANT

# если аккаунта ещё нет — create-user вместо set-role:
CREATE_USER_PASSWORD='<пароль>' npm run provision -- create-user \
  --role ACCOUNTANT --email parvizaka@gmail.com --name "Парвиз"

# Разработческий аккаунт — логин и пароль выбирает Даня:
CREATE_USER_PASSWORD='<пароль>' npm run provision -- create-user \
  --role DEVELOPER --email <логин> --name "Разработчик"
```

Внимание: в проекте может быть только **один активный** `PROJECT_MANAGER`.
Назначение Одиля менеджером деактивирует текущего менеджера этого проекта
(он перестанет входить) — переназначьте его заранее, если он нужен.
Значение `CASHIER` остаётся в enum БД (PostgreSQL не умеет его удалять);
оставшиеся кассиры сохраняют старый доступ «только Касса», пока их не
переназначат.

## 6. Проверка после деплоя

```bash
curl -s https://<api-host>/health/db
# {"status":"ok","database":"up","timestamp":"..."}

curl -s -X POST https://<api-host>/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"manager@example.com","password":"..."}'
# {"accessToken":"...","user":{...}}
```

Если `/health/db` отдаёт 503 — проблема в `DATABASE_URL`
(чаще всего забыт `?sslmode=require` или взята non-pooled строка).
Если логин работает из curl, но в браузере ничего не грузится — это
`CORS_ORIGIN`.

## 7. Откат

Render хранит предыдущие сборки: «Rollback» в панели возвращает код.
Миграции при этом **не откатываются** — поэтому каждая миграция должна
быть обратно совместимой хотя бы на один релиз назад (текущая — является).
Если релиз содержал несовместимую миграцию, откатывать нужно
восстановлением БД из Neon point-in-time, а не кодом.
