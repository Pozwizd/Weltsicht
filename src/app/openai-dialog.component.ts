import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  afterNextRender,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { OpenAIAuthStatus } from '../../shared/workflow';
import { api } from './runtime-client';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-openai-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './openai-dialog.component.html',
  styleUrl: './openai-auth.component.css',
})
export class OpenAIDialogComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly closed = output<void>();
  readonly changed = output<void>();
  readonly status = signal<OpenAIAuthStatus | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly answer = signal('');
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private timer?: ReturnType<typeof setTimeout>;
  private popup: Window | null = null;
  private openedUrl = '';
  private alive = true;
  private generation = 0;
  private readonly destroyRef = inject(DestroyRef);
  constructor() {
    afterNextRender(() => void this.open());
    this.destroyRef.onDestroy(() => {
      this.alive = false;
      clearTimeout(this.timer);
    });
  }
  pending(): boolean {
    return ['starting', 'waiting', 'exchanging'].includes(this.status()?.login?.status ?? '');
  }
  private async open(): Promise<void> {
    this.generation += 1;
    this.error.set('');
    this.dialog().nativeElement.showModal();
    await this.refresh();
  }
  async close(): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    clearTimeout(this.timer);
    if (this.pending()) await this.cancel();
    this.popup?.close();
    this.popup = null;
    this.answer.set('');
    this.dialog().nativeElement.close();
    this.closed.emit();
  }
  private async refresh(): Promise<void> {
    const generation = this.generation;
    clearTimeout(this.timer);
    try {
      const status = await api<OpenAIAuthStatus>('/auth/openai');
      if (!this.alive || generation !== this.generation) return;
      this.status.set(status);
      if (
        status.login?.url &&
        this.pending() &&
        this.popup &&
        !this.popup.closed &&
        this.openedUrl !== status.login.url
      ) {
        this.openedUrl = status.login.url;
        this.popup.location.href = status.login.url;
      }
      if (status.login?.status === 'completed') {
        this.popup?.close();
        this.popup = null;
        this.changed.emit();
      }
      if (status.login?.status === 'failed' || status.login?.status === 'cancelled') {
        this.popup?.close();
        this.popup = null;
      }
      if (this.pending() && this.dialog().nativeElement.open)
        this.timer = setTimeout(() => void this.refresh(), 1000);
    } catch {
      this.error.set(this.t('Не удалось получить состояние OpenAI. Проверьте подключение к серверу.'));
    }
  }
  async start(): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    this.busy.set(true);
    this.error.set('');
    this.answer.set('');
    this.openedUrl = '';
    this.popup = window.open('about:blank', '_blank', 'popup,width=560,height=740');
    if (this.popup) this.popup.opener = null;
    try {
      await api('/auth/openai/login', { method: 'POST', body: '{}' });
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : this.t('Не удалось начать вход.'));
      this.popup?.close();
      this.popup = null;
    } finally {
      this.busy.set(false);
    }
  }
  async submitAnswer(): Promise<void> {
    const login = this.status()?.login;
    if (!login?.prompt || !this.answer().trim() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const value = this.answer();
    this.answer.set('');
    try {
      await api('/auth/openai/answer', {
        method: 'POST',
        body: JSON.stringify({ id: login.id, promptId: login.prompt.id, value }),
      });
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : this.t('Не удалось завершить вход.'));
    } finally {
      this.busy.set(false);
    }
  }
  async cancel(): Promise<void> {
    this.generation += 1;
    const login = this.status()?.login;
    if (!login) return;
    this.busy.set(true);
    this.error.set('');
    clearTimeout(this.timer);
    try {
      this.status.set(
        await api<OpenAIAuthStatus>('/auth/openai/cancel', {
          method: 'POST',
          body: JSON.stringify({ id: login.id }),
        })
      );
    } catch {
      this.error.set(this.t('Не удалось отменить вход. Повторите попытку.'));
    } finally {
      this.popup?.close();
      this.popup = null;
      this.busy.set(false);
      this.answer.set('');
    }
  }
  async logout(): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    this.busy.set(true);
    this.error.set('');
    try {
      this.status.set(await api<OpenAIAuthStatus>('/auth/openai/logout', { method: 'POST', body: '{}' }));
      this.changed.emit();
    } catch {
      this.error.set(this.t('Не удалось отключить ChatGPT. Повторите попытку.'));
    } finally {
      this.busy.set(false);
    }
  }
  setAnswer(event: Event): void {
    this.answer.set((event.target as HTMLInputElement).value);
  }
}
