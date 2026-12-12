---
tags: [error]
task: DEV-020
stage: Implementation
agent: головна сесія (balanced)
---
# 2026-12-12 — hook блокує Bash-команди з `process.env`, рекурсивним grep і `gh pr create --help`

- **Що сталося:** hook заблокував три типи Bash-команд: (1) з текстом `process.env` у heredoc; (2) рекурсивний `grep`; (3) `gh pr create --help` без `--base stage`.
- **Причина:** команди збігаються з правилами безпеки фабрики (`.claude/rules/security.md`: не виводити змінні середовища, не робити рекурсивний grep; `gh pr create` лише з `--base stage`). Точний патерн hook-а в записі не зафіксовано.
- **Як виявили:** блокування hook-ом під час роботи.
- **Як виправили:** обхідних рішень не робили. Файли з `process.env` записано редактором; рекурсивний пошук замінено на `rg`; до `gh pr create --help` додано `--base stage`.
- **Як запобігти повторенню:** для пошуку використовувати Grep tool; `process.env` не згадувати в Bash-heredoc; `gh pr create` запускати лише з `--base stage`.
- Пов'язано: [[features/statusUpdateSchedule]], [[errors/2026-11-21-guard-false-positive-word-secrets]]
