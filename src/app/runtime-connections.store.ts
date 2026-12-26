import { computed, inject, Injectable, signal } from '@angular/core';
import {
  AgentReadinessIssue,
  AgentReadinessReport,
  collectTransitiveGraphs,
  evaluateAgentReadiness,
  localizeReadinessReport,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { MemoryDialogsStore } from './memory-dialogs.store';
import { RunExecutionStore } from './run-execution.store';

@Injectable()
export class RuntimeConnectionsStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly ui = inject(EditorUiStore);
  private readonly memory = inject(MemoryDialogsStore);
  private readonly t = (text: string) => this.i18n.t(text);
  readonly providersAuthOpen = signal(false);
  readonly providersAuthInitial = signal<string | undefined>(undefined);
  readonly connectedProvidersCount = computed(
    () => this.runStore.providers().filter((item) => item.configured).length,
  );
  readonly mcpManagerOpen = signal(false);
  readonly mcpManagerInitialName = signal<string | undefined>(undefined);
  readonly mcpBusy = signal(false);
  readonly mcpError = signal('');
  readonly connectedMcpCount = computed(() => this.runStore.mcpServers().filter((s) => s.connected).length);
  readonly agentReadiness = computed<AgentReadinessReport | null>(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    if (!this.runStore.health() || !this.docStore.nodes().length) return null;
    const lib = this.runStore.library();
    return localizeReadinessReport(
      evaluateAgentReadiness(
        this.docStore.diagram(),
        {
          providers: this.runStore.providers(),
          mcpServers: this.runStore.mcpServers(),
          memoryConnections: this.runStore.memoryConnections(),
          savedWorkflowIds: lib.map((item) => item.workflow.id),
          extraGraphs: collectTransitiveGraphs(
            this.docStore.diagram(),
            (id) => lib.find((item) => item.workflow.id === id)?.workflow,
          ),
        },
        locale,
      ),
      locale,
    );
  });
  readonly hasAgentDependencies = computed(() => {
    const report = this.agentReadiness();
    if (!report) return false;
    return (
      report.requirements.providers.length > 0 ||
      report.requirements.mcpServers.length > 0 ||
      report.requirements.memoryConnections.length > 0 ||
      report.requirements.subworkflowIds.length > 0 ||
      report.missing.length > 0
    );
  });

  openProvidersAuth(providerId?: string): void {
    this.providersAuthInitial.set(providerId);
    this.providersAuthOpen.set(true);
  }

  closeProvidersAuth(): void {
    this.providersAuthOpen.set(false);
    this.providersAuthInitial.set(undefined);
  }

  async reloadMcp(): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      const status = await this.runStore.reloadMcp();
      const connected = status.filter((item) => item.connected).length;
      this.ui.notify(
        status.length
          ? `${this.t('MCP обновлён: подключено серверов')} ${connected} ${this.t('из')} ${status.length}.`
          : this.t('Конфигурация MCP (.mcp.json) не содержит серверов.'),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось обновить MCP.');
      this.mcpError.set(message);
      this.ui.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  async saveMcpServer(event: { name: string; url: string; headers?: Record<string, string> }): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      const status = await this.runStore.saveMcpServer(event.name, event.url, event.headers);
      const saved = status.find((item) => item.name === event.name);
      this.ui.notify(
        saved?.connected
          ? `MCP «${event.name}» ${this.t('подключён')} (${this.t('инструментов:')} ${saved.toolCount}).`
          : `MCP «${event.name}» ${this.t('сохранён')}${saved?.error ? `: ${saved.error}` : ''}.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось сохранить MCP-сервер.');
      this.mcpError.set(message);
      this.ui.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  async deleteMcpServer(name: string): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      await this.runStore.deleteMcpServer(name);
      this.ui.notify(`MCP «${name}» ${this.t('удалён.')}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось удалить MCP-сервер.');
      this.mcpError.set(message);
      this.ui.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  openMcpManager(serverName?: string): void {
    this.mcpError.set('');
    this.mcpManagerInitialName.set(serverName);
    this.mcpManagerOpen.set(true);
  }

  closeMcpManager(): void {
    this.mcpManagerOpen.set(false);
    this.mcpManagerInitialName.set(undefined);
  }

  providerLabel(providerId: string): string {
    return this.runStore.providers().find((item) => item.id === providerId)?.name ?? providerId;
  }

  isProviderReady(providerId: string): boolean {
    return Boolean(this.runStore.providers().find((item) => item.id === providerId)?.configured);
  }

  isMcpReady(serverName: string): boolean {
    return Boolean(this.runStore.mcpServers().find((item) => item.name === serverName)?.connected);
  }

  resolveReadinessIssue(issue: AgentReadinessIssue): void {
    if (issue.kind === 'provider') {
      this.openProvidersAuth(issue.targetId);
    } else if (issue.kind === 'mcp') {
      this.openMcpManager(issue.targetId);
    } else if (issue.kind === 'memory_connection') {
      const req = this.agentReadiness()?.requirements.memoryConnections.find(
        (item) => item.id === issue.targetId,
      );
      this.memory.openMemoryConnections(issue.targetId, req?.backend);
    }
  }
}
