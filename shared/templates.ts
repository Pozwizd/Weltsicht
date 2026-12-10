import {
  emptyDiagram,
  makeLink,
  makeMemoryLink,
  makeNode,
  normalizeStopPolicy,
  type Diagram,
  type TemplateKind,
} from './workflow';

export function templateDiagram(type: TemplateKind): Diagram {
  const workflow = emptyDiagram();
  if (type === 'starter') {
    workflow.title = 'Первый граф';
    workflow.nodes = [
      makeNode('input', 100, 240),
      makeNode('context', 440, 240),
      makeNode('output', 780, 240),
    ];
    workflow.nodes[1].config.text = 'Посмотри на задачу с нескольких сторон. Отделяй факты от предположений.';
    workflow.nodes[2].config.text = 'Задача: {{input}}\n\nКонтекст:\n{{context}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[2].id),
    ];
  } else if (type === 'research') {
    workflow.title = 'Исследование → критика → синтез';
    workflow.nodes = [
      makeNode('input', 80, 240),
      makeNode('agent', 400, 240, 'Исследователь'),
      makeNode('agent', 720, 240, 'Критик'),
      makeNode('agent', 1040, 240, 'Синтез'),
      makeNode('output', 1360, 240),
    ];
    workflow.nodes[1].config.instructions =
      'Исследуй задачу: перечисли известные факты, неизвестное и возможные подходы. Не выдавай предположения за проверенные факты.';
    workflow.nodes[2].color = 'amber';
    workflow.nodes[2].config.instructions =
      'Проверь предложенный анализ. Найди слабые места, противоречия и пропущенные альтернативы. Предложи улучшения.';
    workflow.nodes[2].config.prompt = 'Исходная задача: {{input}}\n\nАнализ:\n{{previous}}';
    workflow.nodes[3].color = 'blue';
    workflow.nodes[3].config.instructions =
      'Сформулируй итоговый ответ, учитывая задачу и замечания критика. Укажи ограничения и конкретные следующие действия.';
    workflow.nodes[3].config.prompt = 'Задача: {{input}}\n\nКритика:\n{{previous}}';
    workflow.links = workflow.nodes
      .slice(0, -1)
      .map((node, i) => makeLink(node.id, workflow.nodes[i + 1].id));
  } else if (type === 'perspectives') {
    workflow.title = 'Две точки зрения → общий вывод';
    workflow.nodes = [
      makeNode('input', 80, 260),
      makeNode('transform', 390, 140, 'Возможности'),
      makeNode('transform', 390, 380, 'Риски'),
      makeNode('collect', 710, 260),
      makeNode('output', 1030, 260),
    ];
    workflow.nodes[1].config.text = 'Возможности и желаемый результат:\n{{input}}';
    workflow.nodes[2].config.text = 'Риски и предположения, которые нужно проверить:\n{{input}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[0].id, workflow.nodes[2].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'compaction') {
    workflow.title = 'Граф-компрессор контекста';
    workflow.nodes = [
      makeNode('input', 80, 260, 'Срез истории'),
      makeNode('transform', 390, 140, 'Цели и решения'),
      makeNode('transform', 390, 380, 'Файлы и открытые вопросы'),
      makeNode('collect', 710, 260, 'Сборка памяти'),
      makeNode('output', 1030, 260, 'Сжатое резюме'),
    ];
    workflow.nodes[1].config.text = '## Цели и принятые решения\nИзвлечено из среза истории:\n{{input}}';
    workflow.nodes[2].config.text =
      '## Артефакты и следующие шаги\nПроверьте упомянутые файлы и незавершённые шаги из среза выше.';
    workflow.nodes[4].config.text = '# Сжатая память сессии\n\n{{previous}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[0].id, workflow.nodes[2].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'verify_fix') {
    workflow.title = 'Код → Проверка → Правка (цикл)';
    const taskNode = makeNode('input', 80, 240, 'Задача');
    const impl = makeNode('agent', 380, 240, 'Исполнитель');
    impl.config.sessionMode = 'shared';
    impl.config.instructions =
      'Реализуй задачу или исправь замечания предыдущей проверки. Кратко перечисли изменения.';
    impl.config.prompt = 'Задача: {{input}}\n\nКонтекст и замечания:\n{{previous}}';
    const review = makeNode('agent', 680, 240, 'Ревьюер / Тесты');
    review.color = 'blue';
    review.config.sessionMode = 'shared';
    review.config.instructions =
      'Проверь решение. Если всё готово — начни ответ со слова PASS. Если нужны правки — напиши FAIL и список замечаний.';
    review.config.prompt = 'Исходная задача: {{input}}\n\nРезультат на проверку:\n{{previous}}';
    const cond = makeNode('condition', 980, 240, 'Проверка пройдена?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 3;
    const out = makeNode('output', 1300, 140, 'Готовый результат');
    out.config.text = '{{previous}}';
    workflow.nodes = [taskNode, impl, review, cond, out];
    workflow.links = [
      makeLink(taskNode.id, impl.id),
      makeLink(impl.id, review.id),
      makeLink(review.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, impl.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
    ];
  } else if (type === 'webhook_triage') {
    workflow.title = 'Webhook-триаж инцидентов';
    const evt = makeNode('input', 80, 240, 'Событие webhook');
    const clf = makeNode('agent', 390, 240, 'Классификатор инцидента');
    clf.config.responseFormat = 'json';
    clf.config.outputSchema =
      '{"type":"object","required":["severity","summary","action"],"properties":{"severity":{"type":"string","enum":["critical","warning","info"]},"summary":{"type":"string"},"action":{"type":"string"}}}';
    clf.config.yieldCheckOperator = 'json_path';
    clf.config.yieldCheckValue = 'summary';
    clf.config.maxTurns = 4;
    clf.config.instructions =
      'Оцени входящее webhook-событие. Верни JSON {"severity":"critical|warning|info","summary":"...","action":"..."}.';
    clf.config.prompt = 'Событие: {{input}}';
    const gate = makeNode('condition', 710, 240, 'Критичный инцидент?');
    gate.config.source = 'previous';
    gate.config.operator = 'json_path';
    gate.config.value = 'severity=critical';
    const escalate = makeNode('output', 1050, 110, 'Экстренная эскалация');
    escalate.color = 'rose';
    escalate.config.text = 'КРИТИЧНЫЙ ИНЦИДЕНТ:\n{{previous}}';
    const normal = makeNode('output', 1050, 360, 'Штатный журнал');
    normal.config.text = 'Штатная обработка:\n{{previous}}';
    workflow.nodes = [evt, clf, gate, escalate, normal];
    workflow.links = [
      makeLink(evt.id, clf.id),
      makeLink(clf.id, gate.id),
      makeLink(gate.id, escalate.id, 'true'),
      makeLink(gate.id, normal.id, 'false'),
    ];
  } else if (type === 'scheduled_monitor') {
    workflow.title = 'Циклический монитор со стоп-политикой';
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 4,
      maxTokens: 30000,
      maxDurationSeconds: 180,
      maxToolErrors: 3,
      goalOperator: 'contains',
      goalValue: 'STATUS: OK',
      onLimit: 'completed',
    });
    const goal = makeNode('input', 80, 240, 'Цель мониторинга');
    const checker = makeNode('agent', 390, 240, 'Агент проверки');
    checker.config.sessionMode = 'shared';
    checker.config.maxTurns = 5;
    checker.config.tools = ['fetch_url'];
    checker.config.instructions =
      'Проверь указанный ресурс или сервис. Если всё в порядке, верни "STATUS: OK" и краткую сводку. Если есть проблема, укажи "STATUS: RETRY" и детали.';
    checker.config.prompt = 'Цель: {{input}}\n\nПредыдущая проверка:\n{{previous}}';
    const cond = makeNode('condition', 710, 240, 'Статус в норме?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'STATUS: OK';
    cond.config.maxIterations = 3;
    const out = makeNode('output', 1050, 140, 'Отчёт монитора');
    out.config.text = '{{previous}}';
    workflow.nodes = [goal, checker, cond, out];
    workflow.links = [
      makeLink(goal.id, checker.id),
      makeLink(checker.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, checker.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
    ];
  } else if (type === 'codemode_research') {
    workflow.title = 'Code Mode синтез по базе знаний';
    const req = makeNode('input', 80, 240, 'Исследовательский запрос');
    const analyst = makeNode('agent', 400, 240, 'Code Mode Аналитик');
    analyst.color = 'blue';
    analyst.config.toolExecutionMode = 'codemode';
    analyst.config.maxTurns = 4;
    analyst.config.tools = ['knowledge_list', 'knowledge_read', 'calculator'];
    analyst.config.yieldCheckOperator = 'contains';
    analyst.config.yieldCheckValue = 'Вывод:';
    analyst.config.instructions =
      'Используй Code Mode (`await tools.knowledge_list()`, `knowledge_read()`, `calculator()`), чтобы за один-два шага собрать факты и сформулировать ответ, начинающийся или содержащий секцию "Вывод:".';
    analyst.config.prompt = 'Запрос: {{input}}';
    const out = makeNode('output', 740, 240, 'Синтезированный отчёт');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, analyst, out];
    workflow.links = [makeLink(req.id, analyst.id), makeLink(analyst.id, out.id)];
  } else if (type === 'archetype_companion') {
    workflow.title = 'Архетип: Личность / Компаньон';
    const msgIn = makeNode('input', 80, 240, 'Сообщение');
    const canon = makeNode('memory_canon', 80, 60, 'Canon (SOUL.md)');
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text =
      '# Характер\n- Помни тон общения, договорённости и эволюцию контекста.\n- Не дублируй сухие заметки в духе wiki.';
    const state = makeNode('memory_state', 340, 60, 'State & Ledger (сцена)');
    state.config.memoryPushTokens = 500;
    const exp = makeNode('memory_experiential', 600, 60, 'Experiential (Hindsight)');
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'dialogue';
    exp.config.memoryPushTokens = 700;
    const companion = makeNode('agent', 400, 240, 'Личность / Компаньон');
    companion.config.sessionMode = 'shared';
    companion.config.instructions =
      'Ты — внимательный персональный собеседник. Учитывай инварианты Canon, текущую сцену из State и ментальные модели опыта.';
    companion.config.prompt = '{{input}}';
    const out = makeNode('output', 740, 240, 'Ответ собеседника');
    out.config.text = '{{previous}}';
    workflow.nodes = [msgIn, canon, state, exp, companion, out];
    workflow.links = [
      makeLink(msgIn.id, companion.id),
      makeMemoryLink(canon.id, companion.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, companion.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(exp.id, companion.id, 'memory_experiential', [
        'onBeforeStep',
        'stepTools',
        'onCycleComplete',
      ]),
      makeLink(companion.id, out.id),
    ];
  } else if (type === 'archetype_code_worker') {
    workflow.title = 'Архетип: Инженерный воркер';
    const taskIn = makeNode('input', 80, 250, 'Инженерная задача');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (AGENTS.md)');
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text =
      '# Код-стайл и проверки\n- Перед выводом PASS проверь тесты и типы.\n- Истина — в текущей ветке и диффах.';
    const wiki = makeNode('memory_wiki', 360, 70, 'Living Wiki (ADR проекта)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 400;
    const state = makeNode('memory_state', 640, 70, 'State & Ledger (итерации)');
    state.config.memoryPushTokens = 500;
    const planner = makeNode('agent', 360, 250, 'Planner');
    planner.config.instructions =
      'Изучи карту репозитория в Living Wiki и сформулируй минимальный план изменений.';
    planner.config.prompt = 'Задача: {{input}}';
    const editor = makeNode('agent', 660, 250, 'Edit & Verify');
    editor.color = 'blue';
    editor.config.sessionMode = 'shared';
    editor.config.instructions =
      'Реализуй правку или исправь замечания предыдущего прогона. Если все тесты и проверки пройдены — начни ответ с PASS, иначе FAIL и список блокеров.';
    editor.config.prompt = 'Задача: {{input}}\n\nПлан / замечания:\n{{previous}}';
    const cond = makeNode('condition', 960, 250, 'Тесты PASS?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 4;
    const out = makeNode('output', 1260, 140, 'Патч готов');
    out.config.text = '{{previous}}';
    workflow.nodes = [taskIn, canon, wiki, state, planner, editor, cond, out];
    workflow.links = [
      makeLink(taskIn.id, planner.id),
      makeLink(planner.id, editor.id),
      makeLink(editor.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, editor.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
      makeMemoryLink(canon.id, planner.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(wiki.id, planner.id, 'memory_wiki', ['onCycleBoot', 'stepTools']),
      makeMemoryLink(canon.id, editor.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, editor.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(wiki.id, editor.id, 'memory_wiki', ['onCycleComplete']),
    ];
  } else if (type === 'archetype_hybrid_mentor') {
    workflow.title = 'Архетип: Гибрид Ментор (Личность + Код)';
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 3,
      maxTokens: 40000,
      onLimit: 'completed',
    });
    const req = makeNode('input', 80, 260, 'Запрос ученика');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (Правила ментора)');
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text =
      '# Ментор\n- Объясняй шаг за шагом.\n- Не смешивай профиль ученика с документацией репозитория.';
    const state = makeNode('memory_state', 340, 70, 'State & Ledger (шаг урока)');
    state.config.memoryPushTokens = 450;
    const exp = makeNode('memory_experiential', 600, 70, 'Experiential (опыт человека)');
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'user_profile';
    exp.config.memoryPushTokens = 550;
    const wiki = makeNode('memory_wiki', 860, 70, 'Living Wiki (устройство репо)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 0;
    const rag = makeNode('memory_rag', 1120, 70, 'Reference RAG (учебники)');
    rag.config.memoryBackend = 'local_bm25';
    const mentor = makeNode('agent', 460, 260, 'Ментор / Напарник');
    mentor.config.sessionMode = 'shared';
    mentor.config.instructions =
      'Помоги по проекту: личный стиль и договорённости бери из Experiential, код/ADR — через Living Wiki и RAG, прогресс пиши в State.';
    mentor.config.prompt = '{{input}}';
    const out = makeNode('output', 820, 260, 'Ответ ментора');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, exp, wiki, rag, mentor, out];
    workflow.links = [
      makeLink(req.id, mentor.id),
      makeLink(mentor.id, out.id),
      makeMemoryLink(canon.id, mentor.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, mentor.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(exp.id, mentor.id, 'memory_experiential', [
        'onBeforeStep',
        'stepTools',
        'onCycleComplete',
      ]),
      makeMemoryLink(wiki.id, mentor.id, 'memory_wiki', ['stepTools', 'onCycleComplete']),
      makeMemoryLink(rag.id, mentor.id, 'memory_rag', ['stepTools']),
    ];
  } else if (type === 'archetype_researcher') {
    workflow.title = 'Архетип: Исследователь знаний';
    const req = makeNode('input', 80, 250, 'Тема исследования');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (Критерии фактов)');
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text =
      '# Правила исследования\n- Любой тезис подтверждай источником из RAG.\n- Проверенные выводы фиксируй в Living Wiki.';
    const state = makeNode('memory_state', 340, 70, 'State & Ledger (гипотезы)');
    state.config.memoryPushTokens = 450;
    const rag = makeNode('memory_rag', 600, 70, 'Reference RAG (корпус)');
    rag.config.memoryBackend = 'local_bm25';
    const wiki = makeNode('memory_wiki', 860, 70, 'Living Wiki (синтез)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 350;
    const search = makeNode('agent', 360, 250, 'Search & Extract');
    search.config.instructions =
      'Найди релевантные источники через Reference RAG и сохрани проверенные факты для синтеза.';
    search.config.prompt = 'Тема: {{input}}\n\nПредыдущие замечания:\n{{previous}}';
    const synth = makeNode('agent', 680, 250, 'Synthesize & Critique');
    synth.color = 'blue';
    synth.config.instructions =
      'Собери синтез в Living Wiki с цитатами. Если источников достаточно — начни ответ с VERIFIED, иначе NEED_MORE и перечисли пробелы.';
    synth.config.prompt = 'Тема: {{input}}\n\nСобранные факты:\n{{previous}}';
    const gate = makeNode('condition', 980, 250, 'Достаточно фактов?');
    gate.config.source = 'previous';
    gate.config.operator = 'contains';
    gate.config.value = 'VERIFIED';
    gate.config.maxIterations = 3;
    const out = makeNode('output', 1280, 140, 'Итоговый отчёт');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, rag, wiki, search, synth, gate, out];
    workflow.links = [
      makeLink(req.id, search.id),
      makeLink(search.id, synth.id),
      makeLink(synth.id, gate.id),
      makeLink(gate.id, out.id, 'true'),
      { ...makeLink(gate.id, search.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
      makeMemoryLink(canon.id, search.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, search.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(rag.id, search.id, 'memory_rag', ['stepTools']),
      makeMemoryLink(canon.id, synth.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, synth.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
      makeMemoryLink(wiki.id, synth.id, 'memory_wiki', ['onBeforeStep', 'stepTools', 'onCycleComplete']),
    ];
  } else {
    workflow.title = 'Разбор по условию';
    workflow.nodes = [
      makeNode('input', 100, 260),
      makeNode('condition', 440, 260),
      makeNode('output', 820, 100, 'Нужен анализ'),
      makeNode('output', 820, 420, 'Прямой ответ'),
    ];
    workflow.nodes[1].config.source = 'input';
    workflow.nodes[1].config.value = '?';
    workflow.nodes[2].config.text = 'В задаче есть вопрос. Уточните исходные данные: {{input}}';
    workflow.nodes[3].config.text = 'Задача принята: {{input}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[2].id, 'true'),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'false'),
    ];
  }
  return workflow;
}
