import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  resolveCompactionPlan,
  WORLDVIEW_BACKENDS,
  WORLDVIEW_CADENCES,
  WORLDVIEW_MODULE_TYPES,
  WORLDVIEW_STRATEGIES,
  type CompactionPlan,
  type Worldview,
  type WorldviewIssue,
  type WorldviewMemoryModule,
  type WorldviewMode,
  type WorldviewPhase,
} from '../../shared/worldview';
import type { MemoryDiagnostic } from '../../shared/worldview-runtime';
import { MEMORY_SLOTS, type Diagram, type MemorySlot } from './diagram.model';
import { I18nService } from './i18n.service';
import { SessionStore } from './session.store';
import { RunExecutionStore } from './run-execution.store';
import type { SessionState } from './diagram.model';
import { api } from './runtime-client';

type Summary = { id: string; name: string; description: string };
type Saved = { worldview: Worldview; redacted: number; issues: WorldviewIssue[] };
type Preview = Saved & { exists: boolean };
type Compiled = {
  mode: WorldviewMode;
  systemPrompt: string;
  openingMessage: string;
  compaction: CompactionPlan;
  phases: WorldviewPhase[];
  policy?: { toolPolicy: string; maxTurns: number };
  tools?: string[];
  snippets: { fileName: string; cli: string; code: string };
};
type Tab = 'core' | 'memory' | 'cycles' | 'export';

const PHASE_NAMES = {
  dialogue: 'Диалог',
  reflection: 'Рефлексия',
  consolidation: 'Консолидация («сон»)',
  proactive: 'Проактивность',
};
const CADENCE_NAMES = {
  every_turns: 'Каждые N реплик',
  session_end: 'В конце сессии',
  schedule: 'По расписанию',
  manual: 'Вручную',
};
const SLOT_NAMES: Record<MemorySlot, string> = {
  onCycleBoot: 'При запуске',
  onBeforeStep: 'Перед ответом',
  stepTools: 'Как инструмент',
  onAfterStep: 'После ответа',
  onCycleComplete: 'В конце сессии',
};
const TYPE_NAMES = {
  canon: 'Канон',
  state: 'Состояние и журнал',
  wiki: 'Вики',
  rag: 'База знаний (RAG)',
  experiential: 'Опыт',
  custom: 'Свой модуль',
};
const STRATEGY_NAMES = {
  sliding: 'Скользящее окно',
  structured: 'Структурированная сводка',
  llm: 'Сводка по своей инструкции',
  graph: 'Граф-компрессор',
};

@Component({
  selector: 'app-worldview-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      dialog {
        width: min(1080px, calc(100vw - 20px));
        height: min(820px, calc(100dvh - 20px));
        max-width: none;
        max-height: none;
        padding: 0;
        border: 1px solid #486b5e;
        border-radius: 14px;
        background: #17231e;
        color: #e2ecdb;
        overflow: hidden;
      }
      dialog::backdrop {
        background: #08100bd4;
        backdrop-filter: blur(5px);
      }
      .shell {
        display: grid;
        grid-template-rows: auto auto 1fr;
        height: 100%;
      }
      header,
      .row,
      nav {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      header {
        justify-content: space-between;
        padding: 12px 16px;
        border-bottom: 1px solid #2f473d;
      }
      h2,
      h3,
      p {
        margin: 0;
      }
      h2 {
        font-size: 17px;
      }
      h3 {
        font-size: 13px;
      }
      .status {
        padding: 0 16px;
        font-size: 12px;
      }
      .status p {
        padding: 6px 0;
      }
      .error {
        color: #ffa99c;
      }
      .ok {
        color: #c6e991;
      }
      .warn {
        color: #e8c982;
      }
      .body {
        display: grid;
        grid-template-columns: 250px minmax(0, 1fr);
        min-height: 0;
      }
      aside,
      main {
        overflow: auto;
        padding: 12px 16px;
      }
      aside,
      main,
      section,
      .stack {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      aside {
        border-right: 1px solid #2f473d;
      }
      main > *,
      section > *,
      aside > * {
        flex-shrink: 0;
      }
      button {
        padding: 7px 11px;
        border: 1px solid #486b5e;
        border-radius: 8px;
        background: #21342b;
        color: inherit;
        cursor: pointer;
        text-align: left;
      }
      button:hover:not(:disabled) {
        background: #2c4538;
      }
      button:disabled {
        opacity: 0.5;
        cursor: default;
      }
      button.primary,
      button[aria-pressed='true'],
      button[aria-selected='true'] {
        border-color: #c6e991;
        color: #c6e991;
      }
      button small {
        display: block;
        color: #96b5a8;
      }
      label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
        color: #b3ccbf;
      }
      label.check {
        flex-direction: row;
        align-items: center;
      }
      input,
      textarea,
      select {
        width: 100%;
        box-sizing: border-box;
        padding: 7px 9px;
        border: 1px solid #3b574a;
        border-radius: 8px;
        background: #101a15;
        color: #e2ecdb;
        font: inherit;
      }
      input[type='checkbox'] {
        width: auto;
      }
      input[type='range'] {
        padding: 0;
      }
      textarea {
        resize: vertical;
      }
      textarea.code,
      pre {
        font-family: Consolas, monospace;
        font-size: 12px;
      }
      pre {
        margin: 0;
        padding: 10px;
        max-height: 260px;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-word;
        border-radius: 8px;
        background: #101a15;
      }
      .card {
        border: 1px solid #2f473d;
        border-radius: 10px;
        padding: 10px;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        gap: 8px;
      }
      .hint {
        font-size: 12px;
        color: #96b5a8;
      }
      @media (max-width: 720px) {
        .body {
          grid-template-columns: 1fr;
          overflow: auto;
        }
        aside,
        main {
          overflow: visible;
        }
        aside {
          border-right: 0;
        }
      }
    `,
  ],
  template: `
    <dialog #dialog aria-labelledby="worldview-title" (cancel)="$event.preventDefault(); close()">
      <div class="shell">
        <header>
          <div>
            <h2 id="worldview-title">{{ t('Взгляд на мир') }}</h2>
            <p class="hint">{{ t('Архитектура мышления в одном переносимом файле .weltsicht.json') }}</p>
          </div>
          <div class="row">
            @if (draft()) {
              <button
                type="button"
                class="primary"
                data-testid="wv-save"
                [disabled]="busy()"
                (click)="save()"
              >
                {{ t(dirty() ? 'Сохранить' : 'Сохранено') }}
              </button>
              <button type="button" [disabled]="busy()" (click)="remove()">{{ t('Удалить') }}</button>
            }
            @if (draft()) {
              <button
                type="button"
                class="primary"
                data-testid="wv-start-conversation"
                [disabled]="busy()"
                (click)="startConversation()"
              >
                {{ t('Начать разговор') }}
              </button>
            }
            <button type="button" data-testid="wv-close" (click)="close()">{{ t('Закрыть') }}</button>
          </div>
        </header>
        <div class="status" aria-live="polite">
          @if (error()) {
            <p class="error" role="alert">{{ error() }}</p>
          }
          @if (notice()) {
            <p class="ok" data-testid="wv-notice">{{ notice() }}</p>
          }
        </div>
        <div class="body">
          <aside>
            <h3>{{ t('Мои взгляды') }}</h3>
            @for (item of items(); track item.id) {
              <button
                type="button"
                [attr.aria-pressed]="draft()?.metadata?.id === item.id"
                (click)="open(item.id)"
              >
                {{ item.name }}
              </button>
            } @empty {
              <p class="hint">{{ t('Пока ничего не сохранено.') }}</p>
            }
            <h3>{{ t('Создать') }}</h3>
            <button
              type="button"
              data-testid="wv-from-graph"
              [disabled]="busy()"
              (click)="create({ graph: graph() })"
            >
              {{ t('Создать из текущего графа') }}<small>{{ graph().title }}</small>
            </button>
            @for (item of templates(); track item.id) {
              <button
                type="button"
                [attr.data-testid]="'wv-template-' + item.id"
                [disabled]="busy()"
                (click)="create({ templateId: item.id })"
              >
                {{ item.name }}<small>{{ item.description }}</small>
              </button>
            }
            <button type="button" [disabled]="busy()" (click)="create({})">{{ t('Пустой взгляд') }}</button>
            <h3>{{ t('Импорт') }}</h3>
            <label
              >{{ t('Файл .weltsicht.json') }}
              <input
                type="file"
                accept=".json,application/json"
                data-testid="wv-import-file"
                (change)="readFile($event)"
              />
            </label>
            <label
              >{{ t('или вставьте JSON') }}
              <textarea
                class="code"
                rows="3"
                data-testid="wv-import-text"
                [value]="importText()"
                (input)="setImportText($event)"
              ></textarea>
            </label>
            <button
              type="button"
              data-testid="wv-import-check"
              [disabled]="busy() || !importText().trim()"
              (click)="previewImport()"
            >
              {{ t('Проверить файл') }}
            </button>
            @if (importPreview(); as preview) {
              <div class="card stack">
                <p>{{ preview.worldview.metadata.name }}</p>
                @if (preview.redacted) {
                  <p class="warn">{{ t('Секретов вычищено:') }} {{ preview.redacted }}</p>
                }
                @for (issue of preview.issues; track $index) {
                  <p [class]="issue.level === 'error' ? 'error' : 'warn'">{{ issue.message }}</p>
                }
                <button type="button" class="primary" data-testid="wv-import-copy" (click)="doImport('copy')">
                  {{ t(preview.exists ? 'Импортировать как копию' : 'Импортировать') }}
                </button>
                @if (preview.exists) {
                  <button type="button" (click)="doImport('replace')">{{ t('Заменить сохранённый') }}</button>
                }
              </div>
            }
          </aside>
          <main>
            @if (draft(); as view) {
              <nav role="tablist">
                @for (item of tabs; track item.id) {
                  <button
                    type="button"
                    role="tab"
                    [attr.data-testid]="'wv-tab-' + item.id"
                    [attr.aria-selected]="tab() === item.id"
                    (click)="selectTab(item.id)"
                  >
                    {{ t(item.label) }}
                  </button>
                }
              </nav>
              @for (issue of issues(); track $index) {
                <p class="hint" [class.error]="issue.level === 'error'">{{ issue.message }}</p>
              }
              @switch (tab()) {
                @case ('core') {
                  <section>
                    <label
                      >{{ t('Название') }}
                      <input
                        data-testid="wv-name"
                        [value]="view.metadata.name"
                        (input)="meta('name', $event)"
                      />
                    </label>
                    <label
                      >{{ t('Описание') }}
                      <textarea
                        rows="2"
                        [value]="view.metadata.description"
                        (input)="meta('description', $event)"
                      ></textarea>
                    </label>
                    <div class="grid">
                      <label
                        >{{ t('Автор')
                        }}<input [value]="view.metadata.author" (input)="meta('author', $event)" />
                      </label>
                      <label
                        >{{ t('Версия')
                        }}<input [value]="view.metadata.version" (input)="meta('version', $event)" />
                      </label>
                    </div>
                    <label
                      >{{ t('SOUL.md: канон, ценности, голос, границы, принципы мышления') }}
                      <textarea
                        class="code"
                        rows="14"
                        data-testid="wv-canon"
                        [value]="view.identity.canon"
                        (input)="identity('canon', $event)"
                      ></textarea>
                    </label>
                    <label
                      >{{ t('Первое сообщение от ИИ') }}
                      <textarea
                        rows="3"
                        data-testid="wv-opening"
                        [value]="view.identity.openingMessage"
                        (input)="identity('openingMessage', $event)"
                      ></textarea>
                    </label>
                    <label
                      >{{ t('Роль (коротко)') }}
                      <textarea
                        rows="2"
                        [value]="view.identity.rolePrompt"
                        (input)="identity('rolePrompt', $event)"
                      ></textarea>
                    </label>
                  </section>
                }
                @case ('memory') {
                  <section>
                    <h3>{{ t('Компакция') }}</h3>
                    <div class="card stack">
                      <label
                        >{{ t('Сжимать при заполнении контекста, %') }}: {{ view.compaction.triggerPercent }}%
                        <input
                          type="range"
                          min="30"
                          max="95"
                          data-testid="wv-trigger-range"
                          [value]="view.compaction.triggerPercent"
                          (input)="compactionNumber('triggerPercent', $event)"
                        />
                        <input
                          type="number"
                          min="30"
                          max="95"
                          data-testid="wv-trigger"
                          [value]="view.compaction.triggerPercent"
                          (change)="compactionNumber('triggerPercent', $event)"
                        />
                      </label>
                      <p class="hint" data-testid="wv-windows">
                        @for (plan of windows(); track plan.contextWindowTokens) {
                          <span
                            >{{ label(plan.contextWindowTokens) }}: {{ plan.triggerTokens }}
                            {{ t('токенов') }};
                          </span>
                        }
                      </p>
                      <div class="grid">
                        <label
                          >{{ t('Оставлять свежий хвост, %') }}
                          <input
                            type="number"
                            min="5"
                            [max]="view.compaction.triggerPercent - 5"
                            [value]="view.compaction.keepRecentPercent"
                            (change)="compactionNumber('keepRecentPercent', $event)"
                          />
                        </label>
                        <label
                          >{{ t('Стратегия') }}
                          <select (change)="setStrategy($event)">
                            @for (item of strategies; track item) {
                              <option [value]="item" [selected]="view.compaction.strategy === item">
                                {{ t(strategyNames[item]) }}
                              </option>
                            }
                          </select>
                        </label>
                      </div>
                      <label class="check">
                        <input
                          type="checkbox"
                          [checked]="view.compaction.preCompactionMemoryFlush"
                          (change)="setFlush($event)"
                        />
                        {{ t('Перед сжатием сохранять вытесняемое в память') }}
                      </label>
                      @if (view.compaction.strategy === 'llm' || view.compaction.strategy === 'graph') {
                        <label
                          >{{ t('Инструкция сжатия') }}
                          <textarea
                            rows="3"
                            [value]="view.compaction.instructions"
                            (input)="setInstructions($event)"
                          ></textarea>
                        </label>
                      }
                    </div>
                    <div class="row">
                      <h3>{{ t('Модули памяти') }}</h3>
                      <button type="button" (click)="addModule()">{{ t('Добавить модуль') }}</button>
                      <button
                        type="button"
                        data-testid="wv-check-memory"
                        [disabled]="busy()"
                        (click)="checkMemory()"
                      >
                        {{ t('Проверить память') }}
                      </button>
                    </div>
                    <p class="hint">
                      {{
                        t(
                          'В файл попадают только имена переменных окружения (WELTSICHT_MEMORY_…), не секреты.'
                        )
                      }}
                    </p>
                    <label
                      >{{ t('Общий бюджет памяти в промпте, токенов') }}
                      <input
                        type="number"
                        min="0"
                        [value]="view.memory.pushBudgetTokens"
                        (change)="setBudget($event)"
                      />
                    </label>
                    @for (module of view.memory.modules; track module.id; let index = $index) {
                      <div class="card stack">
                        <div class="grid">
                          <label
                            >{{ t('Название')
                            }}<input [value]="module.label" (input)="moduleText(index, 'label', $event)" />
                          </label>
                          <label
                            >{{ t('Тип') }}
                            <select (change)="moduleText(index, 'type', $event)">
                              @for (item of moduleTypes; track item) {
                                <option [value]="item" [selected]="module.type === item">
                                  {{ t(typeNames[item]) }}
                                </option>
                              }
                            </select>
                          </label>
                          <label
                            >{{ t('Хранилище') }}
                            <select (change)="moduleText(index, 'backend', $event)">
                              @for (item of backends; track item) {
                                <option [value]="item" [selected]="module.backend === item">
                                  {{ item }}
                                </option>
                              }
                            </select>
                          </label>
                          <label
                            >{{ t('Токенов в промпт') }}
                            <input
                              type="number"
                              min="0"
                              [value]="module.pushTokens"
                              (change)="modulePush(index, $event)"
                            />
                          </label>
                        </div>
                        @if (module.backend !== 'local_sqlite') {
                          <div class="grid">
                            <label
                              >{{ t('Переменная с URL') }}
                              <input
                                placeholder="WELTSICHT_MEMORY_HINDSIGHT_URL"
                                [value]="module.endpointEnvVar ?? ''"
                                (change)="moduleText(index, 'endpointEnvVar', $event)"
                              />
                            </label>
                            <label
                              >{{ t('Переменная с ключом') }}
                              <input
                                placeholder="WELTSICHT_MEMORY_HINDSIGHT_KEY"
                                [value]="module.apiKeyEnvVar ?? ''"
                                (change)="moduleText(index, 'apiKeyEnvVar', $event)"
                              />
                            </label>
                          </div>
                        }
                        <div class="row">
                          @for (slot of slots; track slot) {
                            <label class="check">
                              <input
                                type="checkbox"
                                [checked]="module.slots.includes(slot)"
                                (change)="toggleSlot(index, slot)"
                              />
                              {{ t(slotNames[slot]) }}
                            </label>
                          }
                        </div>
                        <label
                          >{{ t('Постоянное содержимое') }}
                          <textarea
                            rows="2"
                            [value]="module.content"
                            (input)="moduleText(index, 'content', $event)"
                          ></textarea>
                        </label>
                        @if (health()[module.id]; as result) {
                          <p [class]="result.ok ? 'ok' : 'error'" data-testid="wv-health">
                            {{ result.ok ? 'OK' : t('Ошибка') + ': ' + result.error }} ({{ result.latencyMs }}
                            ms)
                          </p>
                        }
                        <button type="button" (click)="removeModule(index)">{{ t('Убрать модуль') }}</button>
                      </div>
                    }
                  </section>
                }
                @case ('cycles') {
                  <section>
                    <p class="hint">
                      {{
                        t(
                          'Фазы чередуются во времени. Расписание запускает окружение, где используется файл.'
                        )
                      }}
                    </p>
                    @for (phase of view.lifecycle.phases; track phase.type; let index = $index) {
                      <div class="card stack">
                        <label class="check">
                          <input
                            type="checkbox"
                            [attr.data-testid]="'wv-phase-' + phase.type"
                            [checked]="phase.enabled"
                            (change)="togglePhase(index)"
                          />
                          <strong>{{ t(phaseNames[phase.type]) }}</strong>
                        </label>
                        @if (phase.type !== 'dialogue') {
                          <div class="grid">
                            <label
                              >{{ t('Когда') }}
                              <select (change)="setCadence(index, $event)">
                                @for (item of cadences; track item) {
                                  <option [value]="item" [selected]="phase.cadence.kind === item">
                                    {{ t(cadenceNames[item]) }}
                                  </option>
                                }
                              </select>
                            </label>
                            @if (phase.cadence.kind === 'every_turns') {
                              <label
                                >N<input
                                  type="number"
                                  min="1"
                                  [value]="phase.cadence.turns ?? 6"
                                  (change)="setCadenceValue(index, 'turns', $event)"
                                />
                              </label>
                            }
                            @if (phase.cadence.kind === 'schedule') {
                              <label
                                >{{ t('Интервал, минут') }}
                                <input
                                  type="number"
                                  min="1"
                                  [value]="phase.cadence.intervalMinutes ?? 1440"
                                  (change)="setCadenceValue(index, 'intervalMinutes', $event)"
                                />
                              </label>
                            }
                          </div>
                        }
                        <label
                          >{{ t('Цель фазы') }}
                          <textarea
                            rows="2"
                            [value]="phase.prompt"
                            (input)="setPhasePrompt(index, $event)"
                          ></textarea>
                        </label>
                      </div>
                    }
                    <div class="card stack">
                      <h3>{{ t('Когнитивный граф') }}</h3>
                      @if (view.cognitiveGraph; as attached) {
                        <p data-testid="wv-graph">
                          {{ attached.title }} · {{ attached.nodes.length }} {{ t('узлов') }}
                        </p>
                      } @else {
                        <p class="hint">{{ t('Граф не прикреплён: агент работает на каноне и фазах.') }}</p>
                      }
                      <div class="row">
                        <button type="button" (click)="attachGraph(true)">
                          {{ t('Прикрепить текущий граф') }}
                        </button>
                        @if (view.cognitiveGraph) {
                          <button type="button" (click)="attachGraph(false)">{{ t('Открепить') }}</button>
                        }
                      </div>
                    </div>
                  </section>
                }
                @case ('export') {
                  <section>
                    <div class="row">
                      <button
                        type="button"
                        class="primary"
                        data-testid="wv-download"
                        [disabled]="busy()"
                        (click)="download()"
                      >
                        {{ t('Скачать .weltsicht.json') }}
                      </button>
                      <button type="button" data-testid="wv-copy" [disabled]="busy()" (click)="copyJson()">
                        {{ t('Копировать JSON') }}
                      </button>
                    </div>
                    <p class="hint">
                      {{ t('Ключи и токены в файл не попадают: они вычищаются при сохранении и экспорте.') }}
                    </p>
                    <div class="row" role="group" [attr.aria-label]="t('Режим использования')">
                      <button
                        type="button"
                        data-testid="wv-mode-chat"
                        [attr.aria-pressed]="mode() === 'chat'"
                        (click)="compile('chat')"
                      >
                        {{ t('Для чата') }} (chat)
                      </button>
                      <button
                        type="button"
                        data-testid="wv-mode-agent"
                        [attr.aria-pressed]="mode() === 'agent'"
                        (click)="compile('agent')"
                      >
                        {{ t('Для агента') }} (agent)
                      </button>
                    </div>
                    @if (compiled(); as result) {
                      <p data-testid="wv-trigger-preview">
                        {{ t('Сжатие при') }} {{ result.compaction.triggerPercent }}% =
                        {{ result.compaction.triggerTokens }} {{ t('токенов') }} (128k)
                      </p>
                      <p>
                        {{ t('Активные фазы') }}:
                        @for (phase of result.phases; track phase.type) {
                          <span>{{ t(phaseNames[phase.type]) }}; </span>
                        }
                      </p>
                      @if (result.policy; as policy) {
                        <p>
                          {{ t('Инструменты') }}: {{ policy.toolPolicy }}; {{ t('шагов не более') }}
                          {{ policy.maxTurns }}
                        </p>
                      }
                      <h3>{{ t('Первое сообщение от ИИ') }}</h3>
                      <pre data-testid="wv-preview-opening">{{ result.openingMessage || '—' }}</pre>
                      <h3>{{ t('Системный промпт') }}</h3>
                      <pre data-testid="wv-preview-prompt">{{ result.systemPrompt }}</pre>
                      <h3>{{ t('Команды CLI') }}</h3>
                      <pre data-testid="wv-cli">{{ result.snippets.cli }}</pre>
                      <h3>{{ t('Код интеграции (TypeScript)') }}</h3>
                      <pre data-testid="wv-code">{{ result.snippets.code }}</pre>
                      <button type="button" (click)="copy(result.snippets.code)">
                        {{ t('Копировать код') }}
                      </button>
                    }
                  </section>
                }
              }
            } @else {
              <p class="hint">
                {{
                  t('Выберите сохранённый взгляд на мир или создайте новый из шаблона или текущего графа.')
                }}
              </p>
            }
          </main>
        </div>
      </div>
    </dialog>
  `,
})
export class WorldviewPanelComponent {
  readonly graph = input.required<Diagram>();
  readonly closed = output<void>();
  private readonly i18n = inject(I18nService);
  private readonly sessionStore = inject(SessionStore);
  private readonly runStore = inject(RunExecutionStore);
  readonly t = (text: string) => this.i18n.t(text);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly tabs: { id: Tab; label: string }[] = [
    { id: 'core', label: 'Ядро' },
    { id: 'memory', label: 'Память и компакция' },
    { id: 'cycles', label: 'Циклы' },
    { id: 'export', label: 'Экспорт и запуск' },
  ];
  readonly phaseNames = PHASE_NAMES;
  readonly cadenceNames = CADENCE_NAMES;
  readonly slotNames = SLOT_NAMES;
  readonly typeNames = TYPE_NAMES;
  readonly strategyNames = STRATEGY_NAMES;
  readonly slots = MEMORY_SLOTS;
  readonly moduleTypes = WORLDVIEW_MODULE_TYPES;
  readonly backends = WORLDVIEW_BACKENDS;
  readonly strategies = WORLDVIEW_STRATEGIES;
  readonly cadences = WORLDVIEW_CADENCES;

  readonly items = signal<Summary[]>([]);
  readonly templates = signal<Summary[]>([]);
  readonly draft = signal<Worldview | null>(null);
  private readonly savedCopy = signal('');
  readonly dirty = computed(() => JSON.stringify(this.draft()) !== this.savedCopy());
  readonly issues = signal<WorldviewIssue[]>([]);
  readonly tab = signal<Tab>('core');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly health = signal<Record<string, MemoryDiagnostic>>({});
  readonly mode = signal<WorldviewMode>('chat');
  readonly compiled = signal<Compiled | null>(null);
  readonly importText = signal('');
  readonly importPreview = signal<Preview | null>(null);
  readonly windows = computed(() => {
    const view = this.draft();
    return view
      ? [128_000, 200_000, 1_000_000].map((size) => resolveCompactionPlan(view.compaction, size))
      : [];
  });

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.run(() => this.refresh());
    });
  }

  label(size: number): string {
    return size >= 1_000_000 ? `${size / 1_000_000}M` : `${size / 1000}k`;
  }

  close(): void {
    if (this.confirmDiscard()) this.closed.emit();
  }

  private confirmDiscard(): boolean {
    return !this.draft() || !this.dirty() || window.confirm(this.t('Отбросить несохранённые изменения?'));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await action();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async refresh(): Promise<void> {
    const data = await api<{ items: Summary[]; templates: Summary[] }>('/worldviews');
    this.items.set(data.items);
    this.templates.set(data.templates);
  }

  private show(saved: Saved): void {
    this.draft.set(saved.worldview);
    this.savedCopy.set(JSON.stringify(saved.worldview));
    this.issues.set(saved.issues);
    this.health.set({});
    this.compiled.set(null);
    if (this.tab() === 'export') void this.compile(this.mode());
  }

  private redactedNotice(count: number, base: string): string {
    return count ? `${this.t(base)} ${this.t('Секретов вычищено:')} ${count}` : this.t(base);
  }

  open(id: string): void {
    if (!this.confirmDiscard()) return;
    void this.run(async () => this.show(await api<Saved>(`/worldviews/${encodeURIComponent(id)}`)));
  }

  create(body: { templateId?: string; graph?: Diagram }): void {
    if (!this.confirmDiscard()) return;
    void this.run(async () => {
      this.tab.set('core');
      const saved = await api<Saved>('/worldviews', { method: 'POST', body: JSON.stringify(body) });
      this.show(saved);
      await this.refresh();
      this.notice.set(this.redactedNotice(saved.redacted, 'Взгляд на мир создан.'));
    });
  }

  private async persist(): Promise<Worldview> {
    const view = this.draft()!;
    if (!this.dirty()) return view;
    const saved = await api<Saved>(`/worldviews/${encodeURIComponent(view.metadata.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ worldview: view }),
    });
    this.draft.set(saved.worldview);
    this.savedCopy.set(JSON.stringify(saved.worldview));
    this.issues.set(saved.issues);
    this.notice.set(this.redactedNotice(saved.redacted, 'Сохранено.'));
    await this.refresh();
    return saved.worldview;
  }

  startConversation(): void {
    const view = this.draft();
    if (!view) return;
    void this.run(async () => {
      const saved = await this.persist();
      const created = await api<SessionState>('/sessions', {
        method: 'POST',
        body: JSON.stringify({ worldviewId: saved.metadata.id, worldviewMode: this.mode() }),
      });
      await this.sessionStore.refreshSessions();
      await this.sessionStore.selectSession(created.id);
      this.runStore.runTab.set('session');
      this.runStore.runnerOpen.set(true);
      this.closed.emit();
    });
  }

  save(): void {
    void this.run(async () => {
      await this.persist();
      if (!this.notice()) this.notice.set(this.t('Сохранено.'));
    });
  }

  remove(): void {
    const view = this.draft();
    if (!view || !window.confirm(`${this.t('Удалить')} «${view.metadata.name}»?`)) return;
    void this.run(async () => {
      await api(`/worldviews/${encodeURIComponent(view.metadata.id)}`, { method: 'DELETE' });
      this.draft.set(null);
      this.issues.set([]);
      await this.refresh();
    });
  }

  checkMemory(): void {
    void this.run(async () => {
      const view = this.draft()!;
      this.health.set({});
      const result = await api<{ ok: boolean; modules: MemoryDiagnostic[] }>(
        `/worldviews/${encodeURIComponent(view.metadata.id)}/check-memory`,
        { method: 'POST', body: JSON.stringify({ worldview: view }), signal: AbortSignal.timeout(60000) }
      );
      this.health.set(Object.fromEntries(result.modules.map((item) => [item.moduleId, item])));
      this.notice.set(this.t(result.ok ? 'Память отвечает.' : 'Есть проблемы с памятью.'));
    });
  }

  selectTab(tab: Tab): void {
    this.tab.set(tab);
    if (tab === 'export') void this.compile(this.mode());
  }

  compile(mode: WorldviewMode): Promise<void> {
    this.mode.set(mode);
    return this.run(async () => {
      const view = this.draft()!;
      this.compiled.set(null);
      this.compiled.set(
        await api<Compiled>(`/worldviews/${encodeURIComponent(view.metadata.id)}/compile`, {
          method: 'POST',
          body: JSON.stringify({ mode, worldview: view }),
        })
      );
    });
  }

  private async exportFile() {
    const view = await this.persist();
    return api<{ fileName: string; content: string; redacted: number }>(
      `/worldviews/${encodeURIComponent(view.metadata.id)}/export`
    );
  }

  download(): void {
    void this.run(async () => {
      const file = await this.exportFile();
      const url = URL.createObjectURL(new Blob([file.content], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.fileName;
      link.click();
      URL.revokeObjectURL(url);
      this.notice.set(this.redactedNotice(file.redacted, 'Файл скачан. Секретов в нём нет.'));
    });
  }

  copyJson(): void {
    void this.run(async () => {
      const file = await this.exportFile();
      await navigator.clipboard.writeText(file.content);
      this.notice.set(this.redactedNotice(file.redacted, 'JSON скопирован. Секретов в нём нет.'));
    });
  }

  copy(text: string): void {
    void this.run(async () => {
      await navigator.clipboard.writeText(text);
      this.notice.set(this.t('Скопировано.'));
    });
  }

  private value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  setImportText(event: Event): void {
    this.importText.set(this.value(event));
    this.importPreview.set(null);
  }

  async readFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 4_000_000) {
      this.error.set(this.t('Файл превышает 4 МБ.'));
      return;
    }
    this.importText.set(await file.text());
    this.previewImport();
  }

  previewImport(): void {
    void this.run(async () => {
      this.importPreview.set(null);
      this.importPreview.set(
        await api<Preview>('/worldviews/import-preview', {
          method: 'POST',
          body: JSON.stringify({ content: this.importText() }),
        })
      );
    });
  }

  doImport(strategy: 'copy' | 'replace'): void {
    if (!this.confirmDiscard()) return;
    void this.run(async () => {
      const saved = await api<Saved>('/worldviews/import', {
        method: 'POST',
        body: JSON.stringify({ content: this.importText(), strategy }),
      });
      this.show(saved);
      this.importText.set('');
      this.importPreview.set(null);
      await this.refresh();
      this.notice.set(this.redactedNotice(saved.redacted, 'Импортировано.'));
    });
  }

  private patch(change: (view: Worldview) => void): void {
    const view = structuredClone(this.draft()!);
    change(view);
    this.draft.set(view);
    this.compiled.set(null);
  }

  meta(key: 'name' | 'description' | 'author' | 'version', event: Event): void {
    this.patch((view) => (view.metadata[key] = this.value(event)));
  }

  identity(key: keyof Worldview['identity'], event: Event): void {
    this.patch((view) => (view.identity[key] = this.value(event)));
  }

  compactionNumber(key: 'triggerPercent' | 'keepRecentPercent', event: Event): void {
    const raw = Math.round(Number(this.value(event)));
    this.patch((view) => {
      const policy = view.compaction;
      if (key === 'triggerPercent') policy.triggerPercent = Math.min(95, Math.max(30, raw || 70));
      else policy.keepRecentPercent = raw || 20;
      policy.keepRecentPercent = Math.min(policy.triggerPercent - 5, Math.max(5, policy.keepRecentPercent));
    });
  }

  setStrategy(event: Event): void {
    this.patch(
      (view) => (view.compaction.strategy = this.value(event) as Worldview['compaction']['strategy'])
    );
  }

  setFlush(event: Event): void {
    this.patch(
      (view) => (view.compaction.preCompactionMemoryFlush = (event.target as HTMLInputElement).checked)
    );
  }

  setInstructions(event: Event): void {
    this.patch((view) => (view.compaction.instructions = this.value(event)));
  }

  setBudget(event: Event): void {
    this.patch((view) => (view.memory.pushBudgetTokens = Math.max(0, Math.round(Number(this.value(event))))));
  }

  addModule(): void {
    this.patch((view) =>
      view.memory.modules.push({
        id: `module-${crypto.randomUUID().slice(0, 8)}`,
        type: 'state',
        label: this.t('Новый модуль'),
        backend: 'local_sqlite',
        content: '',
        slots: ['onCycleBoot'],
        pushTokens: 500,
      })
    );
  }

  removeModule(index: number): void {
    this.patch((view) => view.memory.modules.splice(index, 1));
  }

  moduleText(
    index: number,
    key: 'label' | 'type' | 'backend' | 'content' | 'endpointEnvVar' | 'apiKeyEnvVar',
    event: Event
  ): void {
    const value = this.value(event).trim() ? this.value(event) : '';
    if (
      (key === 'endpointEnvVar' || key === 'apiKeyEnvVar') &&
      value &&
      !/^WELTSICHT_MEMORY_[A-Z0-9_]+$/.test(value)
    ) {
      (event.target as HTMLInputElement).value = this.draft()!.memory.modules[index][key] ?? '';
      this.error.set(this.t('Имя переменной должно начинаться с WELTSICHT_MEMORY_.'));
      return;
    }
    this.error.set('');
    this.patch((view) => {
      const module = view.memory.modules[index] as Record<typeof key, string | undefined>;
      module[key] = value || (key === 'content' || key === 'label' ? '' : undefined);
    });
  }

  modulePush(index: number, event: Event): void {
    this.patch(
      (view) => (view.memory.modules[index].pushTokens = Math.max(0, Math.round(Number(this.value(event)))))
    );
  }

  toggleSlot(index: number, slot: MemorySlot): void {
    this.patch((view) => {
      const module: WorldviewMemoryModule = view.memory.modules[index];
      module.slots = MEMORY_SLOTS.filter((item) => (item === slot) !== module.slots.includes(item));
    });
  }

  togglePhase(index: number): void {
    this.patch((view) => (view.lifecycle.phases[index].enabled = !view.lifecycle.phases[index].enabled));
  }

  setCadence(index: number, event: Event): void {
    this.patch((view) => {
      view.lifecycle.phases[index].cadence = { kind: this.value(event) as WorldviewPhase['cadence']['kind'] };
    });
  }

  setCadenceValue(index: number, key: 'turns' | 'intervalMinutes', event: Event): void {
    this.patch(
      (view) =>
        (view.lifecycle.phases[index].cadence[key] = Math.max(1, Math.round(Number(this.value(event)) || 1)))
    );
  }

  setPhasePrompt(index: number, event: Event): void {
    this.patch((view) => (view.lifecycle.phases[index].prompt = this.value(event)));
  }

  attachGraph(attach: boolean): void {
    this.patch((view) => {
      if (attach) view.cognitiveGraph = structuredClone(this.graph());
      else delete view.cognitiveGraph;
    });
  }
}
