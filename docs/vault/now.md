---
tags: [now]
---
# Зараз (короткий зріз, ≤ 40 рядків, перезаписується)

Оновлено: 2026-12-12.

## У роботі
- **DEV-020 — Lab 5: відкладений статус-апдейт на Temporal** (гілка `feat/temporal-lab5`). Статус: COMPLETED, PR #42 злитий у `stage`; документація — окремим PR. Демо abox описане в LAB5 (скриншоти є, розслідування не завершене).
  - Updatable Timer, агент C, чернетка в `agent_runs`, Update для переносу і скасування — [[features/statusUpdateSchedule]], [[specs/DEV-020]].
  - `factory verify --full` зелений; reviewer (sonnet) і security (opus) без Critical/High; QA без Critical/High/Medium.
  - Tier balanced за рішенням користувача при балах strong (немає codex-рев'ю).
- Документація лабораторної: [[docs/LAB5]] (демо abox, MAX, вибір workflow, обмеження).

## Останні рішення
- D-032 — Updatable Timer, а не `startDelay`; Update для переносу і скасування.
- D-033 — worker з preload `serverOnly.cjs` замість `--conditions=react-server`.
- D-034 — tier balanced за рішенням користувача при балах strong.
- D-035 — порт E2E через `DEVLOG_PLAYWRIGHT_PORT`.

## Помилки задачі
- [[errors/2026-12-12-worker-react-createcontext]] — worker не стартував; знайдено вручну, тепер є `worker.test.ts`.
- [[errors/2026-12-12-e2e-port-3100-busy]] — порт 3100 тримав сторонній port-forward.
- [[errors/2026-12-12-hook-blocks-bash-patterns]] — hook блокує окремі Bash-команди; обхідних рішень не робили.
- [[errors/2026-12-12-approve-with-extra-text]] — `APPROVE <ID>` з додатковим текстом не зараховано.

## Далі
1. Користувач: змерджити PR із демо abox, далі `stage` → `main`. Розслідування в демо не завершилося через ключ Gemini; з робочим ключем скриншоти можна замінити.
2. Користувач: ручний сценарій з `docs/vault/specs/DEV-020.md` (`temporal server start-dev` → `npm run worker` → `npm run dev` → запланувати, перенести, чернетка).
3. Користувач: скриншоти для `docs/LAB5.md`.

## Відкрите
- Follow-up (не виправлено): немає ліміту активних планів і авторизації; PATCH з відповіддю 503 може застосуватися пізніше; відкладена чернетка без часу створення і «Відхилити».
- Чистіше рішення: серверний код `entities` без UI-імпортів (зараз обійдено preload).
- `npm audit` dev-залежностей (cross-spawn critical тощо) існував до задачі.
- Відкрите питання: чи поширюється «спершу показати команду й дочекатися „так“» на правки коду після `APPROVE`, чи лише на пакети, git і платні виклики.
- Відомий дефект фабрики: hooks беруть корінь з `CLAUDE_PROJECT_DIR`; сесію для DEV-020 запускати з `DevLog-temporal`.
- Радар застряглих (агент D) як Entity Workflow — лише після окремого погодження.
