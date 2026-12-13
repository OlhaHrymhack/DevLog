# Лабораторна №5: Temporal

## a) Демо abox

За репозиторієм [den-vasyliev/abox, гілка `feat/temporal-demo`](https://github.com/den-vasyliev/abox/tree/feat/temporal-demo):

- **Лідер** (`alwayson`) бачить події, читає стан кластера й Temporal і вирішує, що робити.
- Кожну роботу отримує **spot** — AX Task з ADK-агентом, що виконується як окремий Temporal workflow; після перезапуску він продовжує з останнього завершеного виклику. (Про ADK сказано лише в README репозиторію; коду чи маніфесту ADK я не перевіряв.)
- Spots пишуть у **кімнати Matrix** через gateway; у кожного розслідування своя кімната, і повідомлення в ній доходить до spot-а.
- Три інтерфейси: **Temporal UI** (dev-сервер у кластері), **AX Studio** (список AX Task) і **Cinny** (клієнт Matrix).

Скриншоти:

### Що вийшло

Демо піднято локально (Docker Desktop, macOS) 12–13.12.2026: `make run` і `make seed`, усі поди працюють. **Розслідування запустилося, але до результату не дійшло:** ключ Gemini відхилено (`API key not valid`).

Список workflow (26): безперервні цикли працюють, окремі проходи reflection і reasoning завершилися `Failed` або `Timed out`:

![Temporal UI демо abox: список workflow](lab5/abox-temporal-list.png)

`RCAWorkflow` після `POST /api/durable/rca`: activity `Spawn` повторюється (спроба 9 з необмежених), бо всі 4 spots зайняті. Workflow при цьому не падає й чекає далі:

![Temporal UI: RCAWorkflow з повторюваною activity Spawn](lab5/abox-temporal-rca.png)

AX Studio: п'ять AX Task, по одній на роботу:

![AX Studio: AX Task, створені alwayson](lab5/abox-ax-studio.png)

Cinny не перевіряв: завдання його не вимагає.

### Що довелося обходити

- **Пам'ять.** README демо просить близько 16 ГБ, у Docker було 11,7 ГБ. Поди піднялися.
- **`make run` падає поза Codespaces:** `scripts/seed.sh` пише в `/workspaces`. Обхід: `ALWAYSON_IDENTITY="$HOME/.alwayson-identity" make run`.
- **`alwayson` не стартує** (`configmap "alwayson-anthropic" not found`), якщо немає ідентичності Anthropic. Обхід: створити цей ConfigMap із порожніми `ANTHROPIC_RULE`, `ANTHROPIC_ORG`, `ANTHROPIC_ACCOUNT`, `ANTHROPIC_WORKSPACE`. У логах лишаються помилки обміну токена Anthropic.
- **Ключ Gemini.** Моделі відповідають `400 API key not valid`, тому агенти не завершують роботу. Зайняті spots — імовірний наслідок цього; окремо причину не перевіряв.

## b) Моя задача: відкладений статус-апдейт (MAX)

Користувач просить апдейт по задачі через N хвилин (типово 5). Temporal чекає на durable-таймері, запускає наявного агента C «Статус-апдейт» і лишає чернетку. Агент нічого не надсилає.

### Схема

```mermaid
sequenceDiagram
    participant UI
    participant API as Next.js API
    participant T as Temporal
    participant W as Worker
    participant DB
    UI->>API: POST …/status-update/schedule
    API->>T: start status-update:<taskId> (fireAt)
    W->>T: таймер до fireAt
    opt перенести або скасувати
        UI->>API: PATCH / DELETE
        API->>T: Update reschedule / cancel
    end
    T->>W: activity generateStatusUpdate
    W->>DB: перевірка задачі, квота, runAgent (агент C)
    W-->>T: { runId, status }
    UI->>API: GET (опитування)
    API->>DB: чернетка з agent_runs
    API-->>UI: чернетка
```

- **Workflow** (`src/server/temporal/workflows.ts`) — лише очікування й порядок кроків. Він детермінований: Temporal відтворює його з історії, тому БД і мережі тут немає.
- **Activity** (`activities.ts`) — уся робота із зовнішнім світом. Саме її Temporal повторює після збоїв.
- **Durable timer** — переживає перезапуск worker-а й застосунку.
- **Update** `reschedule` / `cancel` — синхронна відповідь; validator відхиляє зміну, коли агент уже запущений. **Query** `state` віддає дедлайн і статус.
- Один запланований апдейт на задачу: `workflowId = status-update:<taskId>`, повторний старт під час очікування → 409.
- В історії Temporal немає тексту чернетки, лише `runId` і статус.

### Як запустити

```bash
brew install temporal
temporal server start-dev                                  # термінал 1, UI: http://localhost:8233
TEMPORAL_ADDRESS=localhost:7233 AI_MODE=demo npm run worker   # термінал 2
TEMPORAL_ADDRESS=localhost:7233 AI_MODE=demo npm run dev      # термінал 3
```

Відкрийте задачу → «Статус-апдейт» → «Відкладений апдейт» → 1 хв → «Запланувати апдейт». Worker і застосунок мають дивитися на одну `DATABASE_URL`.

`npm run worker` замість `--conditions=react-server` (так було в плані) підвантажує `serverOnly.cjs`, який гасить лише маркер `server-only`: агенти імпортують публічний index `entities/agentRun`, де є й UI, а серверна збірка React не має `createContext`.

### API `/api/tasks/:id/status-update/schedule`

| Метод | Дія | Помилки |
|---|---|---|
| POST | `{ tone, serious?, delayMinutes = 5 }`, 1–1440 | 400, 404, 409 уже заплановано, 503 |
| PATCH | `{ delayMinutes }`, відлік від зараз | 400, 404, 409 агент уже запущений, 503 |
| DELETE | скасувати | 404, 409, 503 |
| GET | `none`, `scheduled`, `running`, `completed`, `cancelled`, `failed` і чернетка | 503 |

### У застосунку

Апдейт запланований на 5 хвилин, його можна перенести чи скасувати:

![Панель «Статус-апдейт» із запланованим апдейтом](lab5/devlog-scheduled.png)

Після спрацювання з'являється чернетка зі «Скопіювати»:

![Готова відкладена чернетка в панелі «Статус-апдейт»](lab5/devlog-completed-draft.png)

### Temporal UI

Workflow чекає на durable-таймері:

![Running workflow status-update:t9 з таймером на 15 хвилин](lab5/temporal-ui-pending-timer.png)

Завершений workflow: таймер, потім activity `generateStatusUpdate`:

![Completed workflow status-update:t9: таймер на 5 хвилин, потім activity](lab5/temporal-ui-my-run.png)

## c) Який workflow і чому

| Де | Проблема → як зараз | Що дає Temporal |
|---|---|---|
| **Агент C, відкладений апдейт (реалізовано)** | Апдейт потрібен пізніше, а є лише «згенерувати зараз» | Updatable Timer: durable-очікування, перенос і скасування. Delayed Start не підходить: `startDelay` не виконує код workflow до спливання, тому перенести чи запитати стан неможливо |
| Агент D, радар застряглих | Запускається вручну, нічого не пам'ятає між запусками | Updatable Timer + Entity Workflow на задачу: сам прокидається, коли задача «застоялась» (не реалізовано) |
| Агент B, декомпозиція | Уточнення й підтвердження — окремі запуски | Approval + Updates: уточнення й «Створити» в одному workflow (не реалізовано) |

**Повтори.** DevLog уже мав один повтор відхиленого результату з fallback, дедлайн запуску 120 с і обробку refusal та невалідної схеми. **Delayed Retry на 429 додає саме ця задача:** activity читає `Retry-After` і передає його в `nextRetryDelay`; мережа і 5xx повторюються з backoff (до 3 спроб); 400/401/403, відсутня задача чи вичерпана квота — без повторів; refusal і невалідний результат — це fallback, тобто успіх.

**Human-in-the-loop** не змінюється: агенти лише читають, чернетку копіює людина.

## d) Обмеження

- Worker не входить у Docker-образ і Vercel: там функція вимкнена (`TEMPORAL_ADDRESS` порожній).
- Авторизації в застосунку немає: запланувати, перенести чи скасувати може будь-хто з доступом до нього.
- Worker, убитий під час activity, лишає запуск у `agent_runs` зі статусом `running`.
- Кожна повторна спроба витрачає квоту й створює новий запуск: один запланований апдейт — до 3 платних запусків. Ліміту на кількість запланованих апдейтів немає; витрати обмежує лише спільна квота, коли вона ввімкнена.
- Підключення до Temporal без TLS і автентифікації: розраховано на локальний dev-сервер.
- Без запущеного worker-а новий апдейт не приймається (503). Temporal кілька хвилин ще вважає зупинений worker активним.
- Dev-сервер Temporal без `--db-filename` забуває заплановане після перезапуску.
- `PATCH`, на який API відповів 503 (worker зупинений), лишається в черзі Temporal і може застосуватися, коли worker повернеться; нова затримка тоді рахується від моменту обробки.
- Відкладена чернетка не має часу створення й кнопки «Відхилити».
