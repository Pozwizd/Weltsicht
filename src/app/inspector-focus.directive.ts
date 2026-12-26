import { afterRenderEffect, Directive, ElementRef, inject, input } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';

@Directive({ selector: 'input[appInspectorFocus]', standalone: true })
export class InspectorFocusDirective {
  readonly appInspectorFocus = input.required<'name' | 'fragment'>();

  constructor() {
    const editor = inject(CanvasEditorStore);
    const element = inject<ElementRef<HTMLInputElement>>(ElementRef);
    // A new selection can supersede the request while the inspector chunk is loading.
    afterRenderEffect(() => {
      if (editor.inspectorFocus() !== this.appInspectorFocus()) return;
      element.nativeElement.focus();
      editor.inspectorFocus.set(null);
    });
  }
}
