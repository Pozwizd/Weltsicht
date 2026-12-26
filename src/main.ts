import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { COLORS } from '../shared/workflow';

// Canvas, library, inspector and exported SVG share one color table.
for (const { id, hex, fill } of COLORS) {
  document.documentElement.style.setProperty(`--shape-${id}`, hex);
  document.documentElement.style.setProperty(`--shape-${id}-fill`, fill);
}

bootstrapApplication(AppComponent).catch((error: unknown) => console.error(error));
