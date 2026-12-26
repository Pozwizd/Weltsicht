import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import type { OpenAIAuthStatus } from '../../shared/workflow';
import { I18nService } from './i18n.service';
import { OpenAIDialogComponent } from './openai-dialog.component';

@Component({
  selector: 'app-openai-auth',
  standalone: true,
  imports: [OpenAIDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './openai-auth.component.html',
  styleUrl: './openai-auth.component.css',
})
export class OpenAIAuthComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly method = input<OpenAIAuthStatus['method']>('none');
  readonly changed = output<void>();
  readonly opened = signal(false);

  open(): void {
    this.opened.set(true);
  }
}
