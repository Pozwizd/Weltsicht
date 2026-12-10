import {
  ChangeDetectionStrategy,
  computed,
  effect,
  Component,
  ElementRef,
  HostListener,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { localizeNodeDefinition, NODE_TYPES, NodeType } from './diagram.model';
import { I18nService } from './i18n.service';

export type CanvasMenuAction = {
  id: string;
  label: string;
  icon: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
};
export type CanvasMenu = {
  x: number;
  y: number;
  title: string;
  actions: CanvasMenuAction[];
  choices?: NodeType[];
  point: { x: number; y: number };
  source?: string;
  output?: 'default' | 'true' | 'false';
  linkId?: string;
};

@Component({
  selector: 'app-canvas-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './canvas-menu.component.html',
  styleUrl: './canvas-menu.component.css',
})
export class CanvasMenuComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly menu = input.required<CanvasMenu>();
  readonly action = output<string>();
  readonly choose = output<NodeType>();
  readonly dismissed = output<boolean>();
  readonly query = signal('');
  readonly position = signal({ x: 12, y: 12 });
  readonly types = computed(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return NODE_TYPES.map((item) => localizeNodeDefinition(item, locale));
  });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect((onCleanup) => {
      const menu = this.menu();
      this.query.set('');
      const timer = setTimeout(() => {
        this.reposition();
        this.host.nativeElement
          .querySelector<HTMLElement>(menu.choices ? 'input' : '[role="menuitem"]:not(:disabled)')
          ?.focus();
      });
      onCleanup(() => clearTimeout(timer));
    });
  }

  choices() {
    const query = this.query().trim().toLowerCase();
    return this.types().filter(
      (item) =>
        this.menu().choices?.includes(item.type) &&
        `${item.name} ${item.description}`.toLowerCase().includes(query)
    );
  }

  @HostListener('window:resize')
  reposition() {
    const panel = this.host.nativeElement.querySelector<HTMLElement>('.canvas-menu');
    if (!panel) return;
    this.position.set({
      x: Math.max(12, Math.min(this.menu().x, window.innerWidth - panel.offsetWidth - 12)),
      y: Math.max(12, Math.min(this.menu().y, window.innerHeight - panel.offsetHeight - 12)),
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  outside(event: PointerEvent) {
    if (!this.host.nativeElement.contains(event.target as Node)) this.dismissed.emit(false);
  }

  @HostListener('keydown', ['$event'])
  onKey(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismissed.emit(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (event.target instanceof HTMLInputElement && !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const buttons = Array.from(
        this.host.nativeElement.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      );
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? buttons.length - 1
            : event.key === 'ArrowDown'
              ? (index + 1) % buttons.length
              : (index - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      const first = this.choices()[0];
      if (first) this.choose.emit(first.type);
    } else if (event.key === 'Tab') {
      // Return to the canvas before moving on; removed menu items must not strand keyboard focus.
      event.preventDefault();
      this.dismissed.emit(true);
    }
  }
}
