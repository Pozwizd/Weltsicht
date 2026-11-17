import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-icons',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './icons.component.html',
})
export class IconsComponent {}
