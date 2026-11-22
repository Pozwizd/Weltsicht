import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { defineExtension, defineTool } from '@earendil-works/pi-durable';

const projectSummaryTool = defineTool({
  name: 'project_summary',
  label: 'Project Summary',
  description: 'Читает package.json в рабочем каталоге и возвращает краткую сводку о проекте и скриптах.',
  parameters: Type.Object({
    includeScripts: Type.Optional(Type.Boolean()),
  }),
  async execute(args) {
    try {
      const pkgPath = resolve(process.cwd(), 'package.json');
      const raw = JSON.parse(await readFile(pkgPath, 'utf8'));
      const lines = [
        `Проект: ${raw.name ?? '(без названия)'} v${raw.version ?? '0.0.0'}`,
        ...(raw.description ? [`Описание: ${raw.description}`] : []),
      ];
      if (args.includeScripts && raw.scripts) {
        lines.push('Скрипты:');
        for (const [key, cmd] of Object.entries(raw.scripts)) {
          lines.push(`- ${key}: ${cmd}`);
        }
      }
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch {
      return {
        content: [{ type: 'text', text: 'Файл package.json не найден в рабочем каталоге.' }],
      };
    }
  },
});

export default defineExtension({
  name: 'example-project-info',
  tools: [projectSummaryTool],
});
