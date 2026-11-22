import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { SessionContextView, SessionEntryView, SessionState } from './diagram.model';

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
  readonly busy = input(false);

  readonly selectSession = output<string>();
  readonly forkAt = output<{ at: number; title?: string }>();

  readonly entries = computed(() => this.contextView()?.entries ?? []);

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
}
