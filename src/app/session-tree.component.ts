import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type {
  SessionBranchComparison,
  SessionContextView,
  SessionEntryView,
  SessionState,
} from './diagram.model';

type TreeRow = {
  session: SessionState;
  depth: number;
};

@Component({
  selector: 'app-session-tree',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="session-tree">
      <section class="session-tree-branches" aria-label="Дерево веток сессий">
        <span class="eyebrow">ВЕТКИ СЕССИЙ ({{ sessions().length }})</span>
        @for (row of treeRows(); track row.session.id) {
          <button
            type="button"
            class="tree-branch-row"
            [class.active]="activeSession()?.id === row.session.id"
            [style.paddingLeft.px]="10 + row.depth * 18"
            (click)="selectSession.emit(row.session.id)"
          >
            <span class="tree-branch-title">
              @if (row.depth > 0) {
                <span class="tree-branch-connector">↳</span>
              }
              <strong>{{ row.session.title }}</strong>
            </span>
            <span class="tree-branch-meta">
              @if (row.session.forkedAtEntryId) {
                <span class="tree-fork-badge">от #{{ row.session.forkedAtEntryId }}</span>
              }
              @if (activeSession()?.id === row.session.id) {
                <span class="tree-active-badge">активна</span>
              }
            </span>
          </button>
        } @empty {
          <p class="run-placeholder">Создайте сессию, чтобы увидеть дерево веток.</p>
        }
      </section>

      @if (activeSession(); as active) {
        @if (otherSessions().length) {
          <section class="session-compare-box" aria-label="Сравнение веток сессии">
            <div class="compare-toolbar">
              <span class="eyebrow">СРАВНЕНИЕ ВЕТОК</span>
              <select
                aria-label="Ветка для сравнения"
                [value]="compareTargetId()"
                [disabled]="busy() || compareLoading()"
                (change)="onCompareSelect($event)"
              >
                <option value="">Не сравнивать</option>
                @for (other of otherSessions(); track other.id) {
                  <option [value]="other.id">{{ other.title }}</option>
                }
              </select>
            </div>
            @if (compareLoading()) {
              <p class="run-placeholder">Сравниваю ветки…</p>
            } @else if (comparison(); as cmp) {
              <p class="compare-summary">
                Общий префикс: {{ cmp.sharedPrefixCount }} записей · Δ токены:
                {{ cmp.tokenDelta >= 0 ? '+' : '' }}{{ cmp.tokenDelta
                }}{{ cmp.costDelta !== 0 ? ' · Δ $' + cmp.costDelta : '' }}
              </p>
              <div class="compare-grid">
                <div class="compare-branch-card">
                  <strong>{{ cmp.left.title }}</strong>
                  <small>Контекст: {{ cmp.left.estimatedTokens }} / {{ cmp.left.contextWindow }} ток.</small>
                  <small
                    >UsageDoc: {{ cmp.left.usage.totalTokens }} ток. · $ {{ cmp.left.usage.costTotal }}</small
                  >
                  <small>{{ cmp.left.entryCount }} зап. · {{ cmp.left.toolCallCount }} инстр.</small>
                </div>
                <div class="compare-branch-card">
                  <strong>{{ cmp.right.title }}</strong>
                  <small
                    >Контекст: {{ cmp.right.estimatedTokens }} / {{ cmp.right.contextWindow }} ток.</small
                  >
                  <small
                    >UsageDoc: {{ cmp.right.usage.totalTokens }} ток. · $
                    {{ cmp.right.usage.costTotal }}</small
                  >
                  <small>{{ cmp.right.entryCount }} зап. · {{ cmp.right.toolCallCount }} инстр.</small>
                </div>
              </div>
              <div class="compare-files-diff">
                @for (file of cmp.filesDiff.modifiedBoth; track file) {
                  <span class="compare-file-badge both" title="Изменён в обеих ветках">= {{ file }}</span>
                }
                @for (file of cmp.filesDiff.modifiedOnlyLeft; track file) {
                  <span class="compare-file-badge left" title="Изменён только слева">A: {{ file }}</span>
                }
                @for (file of cmp.filesDiff.modifiedOnlyRight; track file) {
                  <span class="compare-file-badge right" title="Изменён только справа">B: {{ file }}</span>
                }
                @if (
                  !cmp.filesDiff.modifiedBoth.length &&
                  !cmp.filesDiff.modifiedOnlyLeft.length &&
                  !cmp.filesDiff.modifiedOnlyRight.length
                ) {
                  <small class="tool-rules-empty">Изменённых файлов в ветках не зафиксировано.</small>
                }
              </div>
              <div class="compare-diverged">
                <div class="compare-diverged-col">
                  <span class="eyebrow"
                    >РАСХОЖДЕНИЕ: {{ cmp.left.title }} ({{ cmp.divergedLeft.length }})</span
                  >
                  @for (entry of cmp.divergedLeft.slice(0, 10); track entry.id) {
                    <div class="compare-entry-chip">
                      <span class="entry-role-badge" [attr.data-role]="entry.role">{{
                        roleLabel(entry.role)
                      }}</span>
                      <span>{{ preview(entry) }}</span>
                    </div>
                  } @empty {
                    <small class="tool-rules-empty">Нет новых записей</small>
                  }
                </div>
                <div class="compare-diverged-col">
                  <span class="eyebrow"
                    >РАСХОЖДЕНИЕ: {{ cmp.right.title }} ({{ cmp.divergedRight.length }})</span
                  >
                  @for (entry of cmp.divergedRight.slice(0, 10); track entry.id) {
                    <div class="compare-entry-chip">
                      <span class="entry-role-badge" [attr.data-role]="entry.role">{{
                        roleLabel(entry.role)
                      }}</span>
                      <span>{{ preview(entry) }}</span>
                    </div>
                  } @empty {
                    <small class="tool-rules-empty">Нет новых записей</small>
                  }
                </div>
              </div>
            }
          </section>
        }

        <section class="session-tree-checkpoints" aria-label="Точки ветвления">
          <span class="eyebrow">ТОЧКИ ВЕТВЛЕНИЯ · {{ active.title }}</span>
          @for (entry of entries(); track entry.id) {
            <div class="tree-entry-row" [attr.data-entry-id]="entry.id" [class.muted]="!entry.inContext">
              <div class="tree-entry-main">
                <span class="entry-id-badge">#{{ entry.id }}</span>
                <span class="entry-role-badge" [attr.data-role]="entry.role">{{
                  roleLabel(entry.role)
                }}</span>
                <span class="tree-entry-preview">{{ preview(entry) }}</span>
              </div>
              <button
                type="button"
                class="button secondary tree-fork-button"
                [disabled]="busy()"
                (click)="forkAt.emit({ at: entry.id })"
              >
                Форк
              </button>
            </div>
          } @empty {
            <p class="run-placeholder">В активной сессии пока нет записей для ветвления.</p>
          }
        </section>
      }
    </div>
  `,
})
export class SessionTreeComponent {
  readonly sessions = input.required<SessionState[]>();
  readonly activeSession = input<SessionState | null>(null);
  readonly contextView = input<SessionContextView | null>(null);
  readonly compareTargetId = input('');
  readonly comparison = input<SessionBranchComparison | null>(null);
  readonly compareLoading = input(false);
  readonly busy = input(false);

  readonly selectSession = output<string>();
  readonly forkAt = output<{ at: number; title?: string }>();
  readonly compareWith = output<string>();

  readonly entries = computed(() => this.contextView()?.entries ?? []);
  readonly otherSessions = computed(() => {
    const activeId = this.activeSession()?.id;
    return this.sessions().filter((item) => item.id !== activeId);
  });

  readonly treeRows = computed<TreeRow[]>(() => {
    const all = this.sessions();
    const byId = new Map(all.map((item) => [item.id, item]));
    const children = new Map<string, SessionState[]>();
    const roots: SessionState[] = [];

    for (const item of all) {
      if (item.parentSessionId && item.parentSessionId !== item.id && byId.has(item.parentSessionId)) {
        const list = children.get(item.parentSessionId) ?? [];
        list.push(item);
        children.set(item.parentSessionId, list);
      } else {
        roots.push(item);
      }
    }

    const rows: TreeRow[] = [];
    const visited = new Set<string>();
    const walk = (node: SessionState, depth: number) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      rows.push({ session: node, depth });
      for (const child of children.get(node.id) ?? []) {
        walk(child, depth + 1);
      }
    };
    for (const root of roots) walk(root, 0);
    for (const item of all) {
      if (!visited.has(item.id)) walk(item, 0);
    }
    return rows;
  });

  roleLabel(role: SessionEntryView['role']): string {
    return (
      (
        {
          system: 'system',
          user: 'user',
          assistant: 'assistant',
          toolResult: 'tool',
          compaction: 'compact',
          reset: 'reset',
          other: 'other',
        } as Record<SessionEntryView['role'], string>
      )[role] ?? role
    );
  }

  preview(entry: SessionEntryView): string {
    const raw = (entry.text || (entry.toolCalls?.length ? entry.toolCalls.map((c) => c.name).join(', ') : ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!raw) return '(пусто)';
    return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw;
  }

  onCompareSelect(event: Event): void {
    this.compareWith.emit((event.target as HTMLSelectElement).value);
  }
}
