# Примеры харнесов и расширений Weltsicht

**Язык / Language:** Русский | [English](README.en.md)

В этом каталоге собраны готовые open-source примеры для визуального редактора, Headless CLI и совместимости с `@earendil-works/pi-durable`:

1. **[verify-fix.harness.json](verify-fix.harness.json)** — переносимый пакет харнеса (`weltsicht.harness-bundle` v1) без секретов и локальных путей:
   - Цикл **«Код → Проверка → Правка»** (`maxIterations: 3`, обратная связь `loop: true`)
   - **Граф-компрессор контекста** для стратегии сжатия `workflow`
   - Гранулярные правила политик инструментов (`deny` для `rm -rf` и `.env*`, `allow` для `git status`)

2. **[extensions/project-info.mjs](extensions/project-info.mjs)** — локальное расширение `pi.dev` (`defineExtension` + `defineTool`), добавляющее инструмент `project_summary`.

## Быстрые команды

Проверить пакет харнеса:

```powershell
npm run cli -- validate examples/verify-fix.harness.json --json
```

Сгенерировать TypeScript-расширение `defineExtension(...)` из пакета:

```powershell
npm run cli -- export examples/verify-fix.harness.json --out .weltsicht/verify-fix.pi-extension.ts
```

Запустить безбраузерный шаблон (без API-ключа):

```powershell
npm run cli -- run template:perspectives --input "Сравнить подходы к кэшированию" --json
```

Запустить `verify-fix.harness.json` в целевом проекте с подключённым провайдером и `--approve-all`:

```powershell
npm run cli -- run examples/verify-fix.harness.json --input "Добавить юнит-тесты" --cwd ./my-project --approve-all
```

Чтобы подключить [extensions/project-info.mjs](extensions/project-info.mjs) к проекту, скопируйте файл в `<cwd>/.weltsicht/extensions/project-info.mjs` и нажмите **«Загрузить из .weltsicht/extensions»** во вкладке **«Сессия»** (или запустите `npm run cli -- run ... --cwd <cwd>`).
