---
tags: [error]
task: DEV-020
stage: Implementation
agent: головна сесія (balanced)
---
# 2026-12-12 — `npm run worker` падав з `react.createContext is not a function`

- **Що сталося:** `npm run worker` не стартував: `react.createContext is not a function`.
- **Причина:** публічний `index.ts` слайсу `entities/agentRun` експортує й UI. Під `--conditions=react-server` (так було в специфікації, щоб пройшов `server-only`) React не має `createContext`, тому імпорт UI падає.
- **Як виявили:** ручний прогін `npm run worker`. Unit-тести не виявили, бо не запускають worker як процес.
- **Як виправили:** worker запускається з preload `src/server/temporal/serverOnly.cjs` замість `--conditions=react-server` (див. [[decisions]] D-033). Додано тест `worker.test.ts`.
- **Як запобігти повторенню:** тест старту worker-а в набір тестів. Чистіше рішення: серверний код не імпортує `entities/agentRun` index (той, що тягне UI). Це не зроблено в DEV-020.
- Пов'язано: [[features/statusUpdateSchedule]], [[specs/DEV-020]]
