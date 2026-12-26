import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TemplateKind } from './diagram.model';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-template-library',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './template-library.component.html',
})
export class TemplateLibraryComponent {
  private readonly i18n = inject(I18nService);
  readonly graphs = inject(GraphLibraryStore);
  readonly t = (text: string) => this.i18n.t(text);
  private readonly templateCatalog: readonly {
    id: TemplateKind;
    tag: string;
    title: string;
    subtitle: string;
    art?: 'flow-art' | 'branch-art' | 'mindmap-art';
  }[] = [
    {
      id: 'archetype_companion',
      tag: '4 узла · Личность + Hindsight',
      title: 'Архетип: Личность / Компаньон',
      subtitle: 'Canon (SOUL.md) + State & Ledger + Experiential Memory без лишней Wiki',
    },
    {
      id: 'archetype_code_worker',
      tag: '7 узлов · Цикл Plan→Edit→Verify',
      title: 'Архетип: Инженерный воркер',
      subtitle: 'Canon + State & Ledger + Living Wiki в цикле правок',
    },
    {
      id: 'archetype_hybrid_mentor',
      tag: '6 узлов · Гибрид потоков',
      title: 'Архетип: Гибрид Ментор (Личность + Код)',
      subtitle: 'Разведение потоков: профиль человека → Hindsight, код и ADR → Living Wiki',
    },
    {
      id: 'archetype_researcher',
      tag: '6 узлов · RAG → Синтез → Wiki',
      title: 'Архетип: Исследователь знаний',
      subtitle: 'Поиск по корпусу Reference RAG с компиляцией проверенных выводов в Living Wiki',
    },
    {
      id: 'verify_fix',
      tag: '5 узлов · цикл',
      title: 'Код → Проверка → Правка (цикл)',
      subtitle: 'Исполнитель и ревьюер повторяют правки до PASS или лимита итераций',
    },
    {
      id: 'webhook_triage',
      tag: '5 узлов · JSON + ветвление',
      title: 'Webhook-триаж инцидентов',
      subtitle: 'Строгий JSON-классификатор с проверкой onYield и веткой эскалации по json_path',
    },
    {
      id: 'scheduled_monitor',
      tag: '4 узла · цикл + стоп-политика',
      title: 'Циклический монитор со стоп-политикой',
      subtitle: 'Перепроверяет цель по циклу до STATUS: OK или достижения лимитов stopPolicy',
    },
    {
      id: 'codemode_research',
      tag: '3 узла · Code Mode',
      title: 'Code Mode синтез по базе знаний',
      subtitle: 'QuickJS-песочница объединяет knowledge_list/read и calculator с проверкой onYield',
    },
    {
      id: 'perspectives',
      tag: '5 узлов · без модели',
      title: 'Две точки зрения → общий вывод',
      subtitle: 'Возможности и риски собираются в один результат',
    },
    {
      id: 'compaction',
      tag: '5 узлов · без API-ключа',
      title: 'Граф-компрессор контекста',
      subtitle: 'Извлекает цели, решения и файлы из истории сессии в сжатое резюме',
    },
    {
      id: 'research',
      tag: '5 узлов · нужна модель',
      title: 'Исследование → критика → синтез',
      subtitle: 'Три роли и общий результат',
      art: 'flow-art',
    },
    {
      id: 'decision',
      tag: '4 узла · без API-ключа',
      title: 'Разбор по условию',
      subtitle: 'Разные пути для разных задач',
      art: 'branch-art',
    },
    {
      id: 'starter',
      tag: '3 узла · без API-ключа',
      title: 'Первый граф',
      subtitle: 'Задача, контекст и результат',
      art: 'mindmap-art',
    },
  ];
  readonly templates = computed(() =>
    this.templateCatalog.map((item) => ({
      ...item,
      tag: this.t(item.tag),
      title: this.t(item.title),
      subtitle: this.t(item.subtitle),
    }))
  );
}
