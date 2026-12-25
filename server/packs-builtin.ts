import { templateDiagram } from '../shared/templates.js';
import { extractFragment, type WorkflowFragment } from '../shared/fragments.js';
import { PACK_KIND, PACK_SCHEMA_VERSION, parsePack, type WeltsichtPack } from '../shared/pack.js';
import type { Diagram, Locale, TemplateKind } from '../shared/workflow.js';

const EPOCH = Date.UTC(2026, 11, 23);

type Definition = {
  id: string;
  name: [string, string];
  description: [string, string];
  tags: string[];
  templates: TemplateKind[];
};

const DEFINITIONS: Definition[] = [
  {
    id: 'builtin-personas',
    name: ['Личности и наставники', 'Personas and mentors'],
    description: [
      'Компаньон и гибридный наставник: канон SOUL.md, слои памяти и общий диалог сессии. Хорошо подходят для каналов.',
      'Companion and hybrid mentor: SOUL.md canon, memory layers and a shared session dialogue. A good fit for channels.',
    ],
    tags: ['persona', 'memory', 'chat'],
    templates: ['archetype_companion', 'archetype_hybrid_mentor'],
  },
  {
    id: 'builtin-engineering',
    name: ['Инженерные воркеры', 'Engineering workers'],
    description: [
      'Инженерный воркер и цикл «исправить и проверить».',
      'Engineering worker and a verify-and-fix loop.',
    ],
    tags: ['code', 'verification'],
    templates: ['archetype_code_worker', 'verify_fix'],
  },
  {
    id: 'builtin-research',
    name: ['Исследование и анализ', 'Research and analysis'],
    description: [
      'Исследователь знаний, исследовательский граф и взгляд с нескольких сторон.',
      'Knowledge researcher, research graph and a multi-perspective review.',
    ],
    tags: ['research', 'analysis'],
    templates: ['archetype_researcher', 'research', 'perspectives'],
  },
];

/** A fragment made of a template's agent and memory nodes, with stable ids. */
function agentFragment(graph: Diagram, id: string): WorkflowFragment | undefined {
  const agent = graph.nodes.find((node) => node.type === 'agent');
  if (!agent) return undefined;
  const attached = graph.links
    .filter(
      (link) => link.to === agent.id && (link.targetPort === 'memory' || link.targetPort === 'compaction'),
    )
    .map((link) => link.from);
  const fragment = extractFragment(graph, [...new Set([agent.id, ...attached])], graph.title.slice(0, 120));
  return { ...fragment, id, createdAt: EPOCH };
}

export function builtinPacks(locale: Locale): WeltsichtPack[] {
  const pick = (pair: [string, string]) => pair[locale === 'en' ? 1 : 0];
  return DEFINITIONS.map((definition) => {
    const workflows = definition.templates.map((kind) => ({
      ...templateDiagram(kind, locale),
      id: `pack-${kind}`,
    }));
    const fragments = workflows
      .slice(0, 2)
      .flatMap((graph) => agentFragment(graph, `${graph.id}-agent`) ?? []);
    return parsePack({
      kind: PACK_KIND,
      schemaVersion: PACK_SCHEMA_VERSION,
      metadata: {
        id: definition.id,
        name: pick(definition.name),
        description: pick(definition.description),
        author: 'Weltsicht',
        version: '1.0.0',
        tags: definition.tags,
        createdAt: EPOCH,
      },
      workflows,
      fragments,
      customMemoryTypes:
        definition.id === 'builtin-personas'
          ? [
              {
                id: 'pack-long-profile',
                name: pick(['Профиль собеседника', 'Interlocutor profile']),
                description: pick([
                  'Локальная эпизодическая память о пользователе',
                  'Local episodic memory about the user',
                ]),
                color: 'rose',
                backend: 'local_experiential',
                streamScope: 'user_profile',
                pushTokens: 600,
                createdAt: EPOCH,
                updatedAt: EPOCH,
              },
            ]
          : [],
      customCompactionTypes:
        definition.id === 'builtin-personas'
          ? [
              {
                id: 'pack-gentle-compaction',
                name: pick(['Бережное сжатие диалога', 'Gentle dialogue compaction']),
                description: pick([
                  'Структурированная сводка с увеличенным свежим хвостом',
                  'Structured summary with a longer recent tail',
                ]),
                color: 'amber',
                strategy: 'structured_memory',
                reserveTokens: 16384,
                keepRecentTokens: 32000,
                flushToMemory: 'on',
                createdAt: EPOCH,
                updatedAt: EPOCH,
              },
            ]
          : [],
    });
  });
}
