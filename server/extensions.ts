import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Extension, Registry } from '@earendil-works/pi-durable';
import type { WorkspaceExtensionStatus } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';
import { assertInsideCwd } from './sessions.js';

const RESERVED_EXTENSIONS = new Set([
  'weltsicht',
  'weltsicht-coding',
  'weltsicht-harness-hooks',
  'weltsicht-mcp',
  'codemode',
  'tool-search',
]);
const FILE_PATTERN = /^[a-zA-Z0-9_-]{1,80}\.(mjs|js|ts)$/;
const MAX_EXTENSION_FILES = 20;

export function createExtensionLoader(registry: Registry) {
  const loadedNames = new Set<string>();
  let latestStatuses: WorkspaceExtensionStatus[] = [];
  let importSeq = 0;

  const clear = (): WorkspaceExtensionStatus[] => {
    for (const name of loadedNames) {
      registry.uninstall({ name });
    }
    loadedNames.clear();
    latestStatuses = [];
    return [];
  };

  const load = async (rawCwd: string): Promise<WorkspaceExtensionStatus[]> => {
    const trimmed = typeof rawCwd === 'string' ? rawCwd.trim() : '';
    if (!trimmed) throw new ApiError(400, 'Укажите рабочий каталог (cwd) для загрузки расширений.');
    const root = resolve(trimmed);
    const rootStat = await stat(root).catch(() => null);
    if (!rootStat || !rootStat.isDirectory()) {
      throw new ApiError(400, `Рабочий каталог (cwd) не существует: ${trimmed}`);
    }

    clear();
    const extDir = join(root, '.weltsicht', 'extensions');
    let entries;
    try {
      entries = await readdir(extDir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        latestStatuses = [];
        return [];
      }
      throw new ApiError(500, 'Не удалось прочитать каталог расширений рабочего пространства.');
    }

    const candidates = entries
      .filter((entry) => entry.isFile() && FILE_PATTERN.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, MAX_EXTENSION_FILES);

    const protectedTools = new Set(
      registry
        .snapshot()
        .tools()
        .filter(
          (entry) =>
            RESERVED_EXTENSIONS.has(entry.extension.name) || entry.extension.name.startsWith('weltsicht-mcp'),
        )
        .map((entry) => entry.tool.name),
    );

    const results: WorkspaceExtensionStatus[] = [];
    for (const file of candidates) {
      try {
        const checkedPath = await assertInsideCwd(extDir, file);
        if (!checkedPath) {
          results.push({
            name: file,
            file,
            loaded: false,
            toolCount: 0,
            tools: [],
            hookCount: 0,
            error: 'Путь расширения выходит за пределы .weltsicht/extensions.',
          });
          continue;
        }
        importSeq += 1;
        const mod = (await import(`${pathToFileURL(checkedPath).href}?t=${Date.now()}-${importSeq}`)) as {
          default?: unknown;
          extension?: unknown;
        };
        let raw = mod.default ?? mod.extension;
        if (typeof raw === 'function') raw = await (raw as () => unknown)();
        if (
          !raw ||
          typeof raw !== 'object' ||
          typeof (raw as { name?: unknown }).name !== 'string' ||
          !(raw as { name: string }).name.trim()
        ) {
          results.push({
            name: file,
            file,
            loaded: false,
            toolCount: 0,
            tools: [],
            hookCount: 0,
            error: 'Модуль должен экспортировать расширение Pi Durable с полем name.',
          });
          continue;
        }
        const ext = raw as Extension;
        const name = ext.name.trim();
        if (RESERVED_EXTENSIONS.has(name) || name.startsWith('weltsicht-mcp')) {
          results.push({
            name,
            file,
            loaded: false,
            toolCount: 0,
            tools: [],
            hookCount: 0,
            error: `Имя расширения "${name}" зарезервировано системой.`,
          });
          continue;
        }
        if (loadedNames.has(name)) {
          results.push({
            name,
            file,
            loaded: false,
            toolCount: 0,
            tools: [],
            hookCount: 0,
            error: `Расширение "${name}" уже загружено из другого файла.`,
          });
          continue;
        }
        const toolNames = (ext.tools ?? []).map((t) => t.name);
        const shadowed = toolNames.find((toolName) => protectedTools.has(toolName));
        if (shadowed) {
          results.push({
            name,
            file,
            loaded: false,
            toolCount: 0,
            tools: [],
            hookCount: 0,
            error: `Инструмент "${shadowed}" конфликтует с системным инструментом.`,
          });
          continue;
        }
        registry.install(ext);
        loadedNames.add(name);
        results.push({
          name,
          file,
          loaded: true,
          toolCount: toolNames.length,
          tools: toolNames,
          hookCount: ext.hooks?.length ?? 0,
        });
      } catch (error) {
        results.push({
          name: file,
          file,
          loaded: false,
          toolCount: 0,
          tools: [],
          hookCount: 0,
          error: error instanceof Error ? error.message : 'Ошибка загрузки расширения.',
        });
      }
    }

    latestStatuses = results;
    return results.map((item) => ({ ...item, tools: [...item.tools] }));
  };

  const formatStatus = (item: WorkspaceExtensionStatus): WorkspaceExtensionStatus => ({
    ...item,
    tools: [...item.tools],
    ...(item.error ? { error: tr(item.error) } : {}),
  });

  return {
    status: (): WorkspaceExtensionStatus[] => latestStatuses.map(formatStatus),
    load,
    clear,
    isWorkspaceExtension: (name: string) => loadedNames.has(name),
  };
}
