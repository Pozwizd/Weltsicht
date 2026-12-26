import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { GraphDocumentStore } from './graph-document.store';

@Injectable()
export class EditorUiStore {
  private readonly docStore = inject(GraphDocumentStore);
  readonly channelsOpen = signal(false);
  readonly packsOpen = signal(false);
  private toastTimer?: ReturnType<typeof setTimeout>;
  readonly tab = signal<'shapes' | 'templates' | 'layers' | 'graphs' | 'patterns'>('shapes');
  readonly sidebarOpen = signal(false);
  readonly inspectorOpen = signal(false);
  readonly exportOpen = signal(false);
  readonly toast = signal('');
  readonly fragmentName = signal('');
  readonly fragmentBusy = signal(false);
  readonly fragmentFormOpen = signal(false);
  readonly showValidation = signal(false);
  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.toastTimer));
  }
  notify(message: string): void {
    clearTimeout(this.toastTimer);
    this.docStore.toastUndo.set(false);
    this.toast.set(message);
    this.toastTimer = setTimeout(() => {
      this.toast.set('');
      this.docStore.toastUndo.set(false);
    }, 6000);
  }
}
