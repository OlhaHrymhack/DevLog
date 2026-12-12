---
tags: [feature]
task: DEV-020
pr: https://github.com/OlhaHrymhack/DevLog/pull/42
---
# Відкладений статус-апдейт на Temporal (агент C)

- **Що зроблено:** користувач планує статус-апдейт по задачі із затримкою (типово 5 хв, 1–1440). Temporal workflow `status-update:<taskId>` чекає на durable-таймері, у момент спрацювання запускає наявного агента C через `runAgent` і лишає результат чернеткою в `agent_runs.result_json`. Агент нічого не надсилає. Користувач може перенести спрацювання (PATCH) або скасувати (DELETE); стан читається через GET.
- **Acceptance criteria:**
  - AC-1: запланований апдейт запускає агента C лише після затримки; чернетка збережена в `agent_runs`.
  - AC-2: перенос зсуває спрацювання; перенос після запуску агента відхиляється.
  - AC-3: скасування завершує workflow без виклику агента.
  - AC-4: тимчасові помилки повторюються (429 з `Retry-After`), non-retryable не повторюються, fallback агента вважається успіхом.
  - AC-5: API валідує вхід і віддає коди та формат помилок зі специфікації.
  - AC-6: без `TEMPORAL_ADDRESS` застосунок працює як раніше, API дає 503, кнопка прихована; `npm run build` проходить.
  - AC-7: activity працює в demo-режимі без `OPENAI_API_KEY`; за ввімкненої квоти резервує спробу.
  - AC-8: UI показує вибір затримки, «спрацює о HH:MM», «Перенести», «Скасувати», чернетку зі «Скопіювати».
  - Статус перевірок: `factory verify --full` зелений; reviewer (sonnet) і security (opus) без Critical/High; QA без Critical/High/Medium. Покриття AC тестами: unit workflow (time-skipping), activity, route/service, компонентні тести feature, E2E (без `TEMPORAL_ADDRESS` кнопки немає).
- **Як працює:**
  - `src/server/temporal/`: `config.ts`, `client.ts` (з дедлайном на виклики), `workflows.ts` (лише `@temporalio/workflow` і type-only імпорти), `activities.ts`, `worker.ts`, `service.ts`.
  - Затримка — `condition(..., timeout)`, а не `startDelay`: тому перенос і Query можливі. Перенос і скасування — Update з validator; скасування завершує workflow нормально зі статусом `cancelled`.
  - Activity читає `runId` з події `run`, обгортає `ModelClient` для класифікації помилок провайдера, резервує квоту через `reserveAgentQuota`, якщо `env.agentQuota` увімкнена.
  - Worker: `npm run worker` (preload `src/server/temporal/serverOnly.cjs`, див. [[decisions]] D-033).
  - API: `src/app/api/tasks/[id]/status-update/schedule/route.ts` (POST, PATCH, DELETE, GET); помилки у форматі `{ error: { code, message, details? } }`.
  - Клієнт: `src/entities/agentRun/` (Zod-схеми, API-клієнт), `src/features/scheduleStatusUpdate/`, підключення в `StatusUpdatePanel`.
  - Health-роут отримує прапорець `temporal`.
  - Специфікація і рішення: [[specs/DEV-020]]; рішення — [[decisions]] D-032…D-035.
- **Обмеження / що свідомо не зроблено:**
  - Worker не входить у Docker-образ і Vercel; для запуску потрібен окремий процес і Temporal-сервер (`temporal server start-dev`).
  - Авторизації немає: будь-хто з доступом до застосунку може планувати й скасовувати.
  - Повтори на 429 і мережі витрачають квоту і створюють новий запуск агента.
  - Вбитий під час activity worker лишає запуск `running`.
  - PATCH з відповіддю 503 може застосуватися пізніше.
  - Немає ліміту кількості активних планів.
  - Відкладена чернетка без часу створення і без дії «Відхилити».
  - Радар застряглих (агент D) як Entity Workflow — окремо, лише після погодження.
  - Tier `balanced` замість `strong` (рішення користувача): немає codex-рев'ю.
  - Чистіше рішення — серверний код без імпортів з `entities/agentRun` index (він тягне UI); не зроблено, у worker обійдено через preload (D-033).
  - `npm audit`: критичні знахідки в dev-залежностях (зокрема cross-spawn) існували до задачі, не виправлялись.
- **Помилки під час розробки:**
  - [[errors/2026-12-12-worker-react-createcontext]]
  - [[errors/2026-12-12-e2e-port-3100-busy]]
  - [[errors/2026-12-12-hook-blocks-bash-patterns]]
  - [[errors/2026-12-12-approve-with-extra-text]]
