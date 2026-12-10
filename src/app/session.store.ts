import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import type {
  CompactionStrategy,
  NodeConfig,
  RunState,
  SessionBranchComparison,
  SessionContextView,
  SessionEventSnapshot,
  SessionJson,
  SessionState,
  ToolExecutionModeChoice,
  ToolPolicy,
  ToolPolicyRule,
} from './diagram.model';
import { runtimeApi } from './runtime-client';
import { I18nService } from './i18n.service';

const ACTIVE_SESSION_KEY = 'weltsicht.activeSession';

function loadStoredSessionId(): string {
  try {
    return localStorage.getItem(ACTIVE_SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

function persistSessionId(id: string): void {
  try {
    if (id) localStorage.setItem(ACTIVE_SESSION_KEY, id);
    else localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export type CreateSessionPayload = {
  title?: string;
  workflowId?: string;
  cwd?: string;
  provider?: string;
  model?: string;
  thinkingLevel?: NodeConfig['thinkingLevel'];
  instructions?: string;
  tools?: string[];
  toolExecutionMode?: ToolExecutionModeChoice;
  maxTurns?: number;
  toolPolicy?: ToolPolicy;
  toolRules?: ToolPolicyRule[];
  compactionStrategy?: CompactionStrategy;
  compactionWorkflowId?: string;
};

@Injectable()
export class SessionStore {
  private readonly i18n = inject(I18nService);
  private readonly destroyRef = inject(DestroyRef);
  private stream: EventSource | null = null;
  private streamSessionId = '';
  private lastHeadId: number | null = null;
  private lastEntryCount = -1;
  private lastBusy = false;

  readonly sessions = signal<SessionState[]>([]);
  readonly activeSessionId = signal<string>(loadStoredSessionId());
  readonly activeSession = computed(() => {
    const id = this.activeSessionId();
    return this.sessions().find((item) => item.id === id) ?? null;
  });
  readonly snapshot = signal<SessionEventSnapshot | null>(null);
  readonly contextView = signal<SessionContextView | null>(null);
  readonly compareTargetId = signal<string>('');
  readonly branchComparison = signal<SessionBranchComparison | null>(null);
  readonly compareLoading = signal(false);
  readonly streamConnected = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');

  constructor() {
    this.destroyRef.onDestroy(() => this.closeStream());
  }

  async refreshSessions(): Promise<void> {
    try {
      const list = await runtimeApi.sessions();
      this.sessions.set(list);
      const id = this.activeSessionId();
      if (id && list.some((item) => item.id === id)) {
        if (!this.stream || this.streamSessionId !== id) this.openStream(id);
        await this.refreshContext();
      } else if (id) {
        await this.selectSession('');
      }
    } catch {
      // Runtime offline banner already communicates connectivity loss.
    }
  }

  async selectSession(id: string): Promise<void> {
    this.activeSessionId.set(id);
    persistSessionId(id);
    this.error.set('');
    this.closeStream();
    this.snapshot.set(null);
    this.contextView.set(null);
    this.compareTargetId.set('');
    this.branchComparison.set(null);
    this.compareLoading.set(false);
    this.lastHeadId = null;
    this.lastEntryCount = -1;
    this.lastBusy = false;
    if (!id) return;
    this.openStream(id);
    await this.refreshContext();
  }

  async createSession(input: CreateSessionPayload): Promise<SessionState> {
    this.busy.set(true);
    this.error.set('');
    try {
      const created = await runtimeApi.createSession(input);
      this.sessions.update((all) => [created, ...all.filter((item) => item.id !== created.id)]);
      await this.selectSession(created.id);
      return created;
    } catch (err) {
      this.setError(err, 'Не удалось создать сессию.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async updateActiveSession(
    patch: Partial<{
      title: string;
      workflowId: string;
      cwd: string;
      provider: string;
      model: string;
      thinkingLevel: NodeConfig['thinkingLevel'];
      instructions: string;
      tools: string[];
      toolExecutionMode: ToolExecutionModeChoice;
      maxTurns: number;
      toolPolicy: ToolPolicy;
      toolRules: ToolPolicyRule[];
      compactionStrategy: CompactionStrategy;
      compactionWorkflowId: string;
    }>,
  ): Promise<SessionState | null> {
    const active = this.activeSession();
    if (!active) return null;
    this.busy.set(true);
    this.error.set('');
    try {
      const updated = await runtimeApi.updateSession(active.id, patch);
      this.upsertSession(updated);
      return updated;
    } catch (err) {
      this.setError(err, 'Не удалось обновить параметры сессии.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async deleteSession(id: string): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await runtimeApi.deleteSession(id);
      this.sessions.update((all) => all.filter((item) => item.id !== id));
      if (this.activeSessionId() === id) await this.selectSession('');
      else if (this.compareTargetId() === id) {
        this.compareTargetId.set('');
        this.branchComparison.set(null);
      }
    } catch (err) {
      this.setError(err, 'Не удалось удалить сессию.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async compareWith(otherId: string): Promise<void> {
    const activeId = this.activeSessionId();
    const targetId = otherId.trim();
    this.compareTargetId.set(targetId);
    if (!activeId || !targetId || activeId === targetId) {
      this.branchComparison.set(null);
      this.compareLoading.set(false);
      return;
    }
    this.compareLoading.set(true);
    this.error.set('');
    try {
      const result = await runtimeApi.compareSessions(activeId, targetId);
      if (this.activeSessionId() === activeId && this.compareTargetId() === targetId) {
        this.branchComparison.set(result);
      }
    } catch (err) {
      this.branchComparison.set(null);
      this.setError(err, 'Не удалось сравнить ветки сессии.');
    } finally {
      this.compareLoading.set(false);
    }
  }

  async runGraphTurn(input: string, workflowId: string, revision: number): Promise<RunState> {
    const active = this.activeSession();
    if (!active) throw new Error(this.i18n.t('Нет активной сессии для выполнения хода.'));
    this.error.set('');
    const run = await runtimeApi.startSessionTurn(active.id, {
      input,
      workflowId,
      revision,
      requestId: crypto.randomUUID(),
    });
    const refreshed = await runtimeApi.getSession(active.id).catch(() => null);
    if (refreshed) this.upsertSession(refreshed);
    void this.refreshContext();
    return run;
  }

  async steer(content: string, mode: 'steer' | 'followUp'): Promise<void> {
    const active = this.activeSession();
    const text = content.trim();
    if (!active || !text) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const res = await runtimeApi.steerSession(active.id, text, mode);
      this.upsertSession(res.session);
      await this.refreshContext();
    } catch (err) {
      this.setError(err, 'Не удалось отправить сообщение в сессию.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async continueRun(): Promise<void> {
    const active = this.activeSession();
    if (!active) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const res = await runtimeApi.continueSession(active.id);
      this.upsertSession(res.session);
      await this.refreshContext();
    } catch (err) {
      this.setError(err, 'Не удалось продолжить генерацию сессии.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async abort(): Promise<void> {
    const active = this.activeSession();
    if (!active) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const updated = await runtimeApi.abortSession(active.id);
      this.upsertSession(updated);
    } catch (err) {
      this.setError(err, 'Не удалось прервать сессию.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async reset(handoff?: string): Promise<void> {
    const active = this.activeSession();
    if (!active) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const updated = await runtimeApi.resetSession(active.id, handoff?.trim() || undefined);
      this.upsertSession(updated);
      await this.refreshContext();
    } catch (err) {
      this.setError(err, 'Не удалось сбросить сессию.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async fork(at: number, title?: string): Promise<SessionState | null> {
    const active = this.activeSession();
    if (!active) return null;
    this.busy.set(true);
    this.error.set('');
    try {
      const child = await runtimeApi.forkSession(active.id, at, title?.trim() || undefined);
      this.sessions.update((all) => [child, ...all.filter((item) => item.id !== child.id)]);
      await this.selectSession(child.id);
      return child;
    } catch (err) {
      this.setError(err, 'Не удалось создать ветку (форк) сессии.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async compact(
    strategy?: CompactionStrategy,
    instructions?: string,
    compactionWorkflowId?: string,
  ): Promise<{ compacted: boolean } | null> {
    const active = this.activeSession();
    if (!active) return null;
    this.busy.set(true);
    this.error.set('');
    try {
      const res = await runtimeApi.compactSession(active.id, {
        ...(strategy ? { strategy } : {}),
        ...(instructions?.trim() ? { instructions: instructions.trim() } : {}),
        ...(compactionWorkflowId !== undefined ? { compactionWorkflowId } : {}),
      });
      this.contextView.set(res.context);
      const updated = await runtimeApi.getSession(active.id).catch(() => null);
      if (updated) this.upsertSession(updated);
      return { compacted: res.compacted };
    } catch (err) {
      this.setError(err, 'Не удалось выполнить сжатие контекста.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async editContext(target: number, action: 'omit' | 'replace', text?: string): Promise<void> {
    const active = this.activeSession();
    if (!active) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const next = await runtimeApi.editSessionContext(active.id, { target, action, text });
      this.contextView.set(next);
    } catch (err) {
      this.setError(err, 'Не удалось изменить контекст сессии.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async decideTool(
    approvalId: string,
    decision: 'allow' | 'allow_session' | 'deny',
    args?: Record<string, SessionJson>,
    reason?: string,
  ): Promise<void> {
    const active = this.activeSession();
    if (!active) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const updated = await runtimeApi.decideSessionTool(active.id, {
        approvalId,
        decision,
        ...(args !== undefined ? { args } : {}),
        ...(reason !== undefined ? { reason } : {}),
      });
      this.upsertSession(updated);
    } catch (err) {
      this.setError(err, 'Не удалось отправить решение по инструменту.');
      throw err;
    } finally {
      this.busy.set(false);
    }
  }

  async refreshContext(): Promise<void> {
    const id = this.activeSessionId();
    if (!id) {
      this.contextView.set(null);
      return;
    }
    try {
      const view = await runtimeApi.sessionContext(id);
      if (this.activeSessionId() === id) {
        this.contextView.set(view);
        this.lastHeadId = view.headEntryId;
        this.lastEntryCount = view.entries.length;
      }
    } catch {
      // Ignore transient refresh failure when switching sessions.
    }
  }

  private upsertSession(next: SessionState): void {
    this.sessions.update((all) => {
      const idx = all.findIndex((item) => item.id === next.id);
      if (idx === -1) return [next, ...all];
      const copy = [...all];
      copy[idx] = next;
      return copy;
    });
  }

  private openStream(id: string): void {
    this.closeStream();
    const stream = new EventSource(`/api/sessions/${encodeURIComponent(id)}/events`);
    this.stream = stream;
    this.streamSessionId = id;
    stream.onopen = () => {
      if (this.stream === stream) this.streamConnected.set(true);
    };
    stream.onmessage = (event) => {
      if (this.stream !== stream) return;
      try {
        const snap = JSON.parse(event.data) as SessionEventSnapshot;
        this.snapshot.set(snap);
        this.streamConnected.set(true);
        this.upsertSession(snap.session);

        const nextHeadId = snap.entries.at(-1)?.id ?? null;
        const entryChanged =
          snap.entries.length !== this.lastEntryCount ||
          (nextHeadId !== null && nextHeadId !== this.lastHeadId);
        const becameIdle = this.lastBusy && !snap.busy;
        this.lastBusy = snap.busy;
        if (entryChanged || becameIdle) {
          this.lastEntryCount = snap.entries.length;
          if (nextHeadId !== null) this.lastHeadId = nextHeadId;
          void this.refreshContext();
        }
      } catch {
        this.streamConnected.set(false);
      }
    };
    stream.onerror = () => {
      if (this.stream === stream) this.streamConnected.set(false);
    };
  }

  private closeStream(): void {
    this.stream?.close();
    this.stream = null;
    this.streamSessionId = '';
    this.streamConnected.set(false);
  }

  private setError(err: unknown, fallback: string): void {
    this.error.set(err instanceof Error && err.message ? err.message : this.i18n.t(fallback));
  }
}
