import {
  emptyDiagram,
  getActiveLocale,
  makeLink,
  makeMemoryLink,
  makeNode,
  normalizeStopPolicy,
  type Diagram,
  type Locale,
  type TemplateKind,
} from './workflow';

export function templateDiagram(type: TemplateKind, locale: Locale = getActiveLocale()): Diagram {
  const en = locale === 'en';
  const t = (ru: string, enText: string) => (en ? enText : ru);
  const node = (nodeType: Parameters<typeof makeNode>[0], x: number, y: number, label?: string) =>
    makeNode(nodeType, x, y, label, locale);
  const link = (
    from: string,
    to: string,
    output: Parameters<typeof makeLink>[2] = 'default',
    targetPort = 'input',
  ) => makeLink(from, to, output, targetPort, locale);

  const workflow = emptyDiagram(locale);
  if (type === 'starter') {
    workflow.title = t('Первый граф', 'Starter Graph');
    workflow.nodes = [node('input', 100, 240), node('context', 440, 240), node('output', 780, 240)];
    workflow.nodes[1].config.text = t(
      'Посмотри на задачу с нескольких сторон. Отделяй факты от предположений.',
      'Examine the task from multiple angles. Separate verified facts from assumptions.',
    );
    workflow.nodes[2].config.text = t(
      'Задача: {{input}}\n\nКонтекст:\n{{context}}',
      'Task: {{input}}\n\nContext:\n{{context}}',
    );
    workflow.links = [
      link(workflow.nodes[0].id, workflow.nodes[1].id),
      link(workflow.nodes[1].id, workflow.nodes[2].id),
    ];
  } else if (type === 'research') {
    workflow.title = t('Исследование → критика → синтез', 'Research → Critique → Synthesis');
    workflow.nodes = [
      node('input', 80, 240),
      node('agent', 400, 240, t('Исследователь', 'Researcher')),
      node('agent', 720, 240, t('Критик', 'Critic')),
      node('agent', 1040, 240, t('Синтез', 'Synthesizer')),
      node('output', 1360, 240),
    ];
    workflow.nodes[1].config.instructions = t(
      'Исследуй задачу: перечисли известные факты, неизвестное и возможные подходы. Не выдавай предположения за проверенные факты.',
      'Research the task: list known facts, open unknowns, and candidate approaches. Never present assumptions as verified facts.',
    );
    workflow.nodes[2].color = 'amber';
    workflow.nodes[2].config.instructions = t(
      'Проверь предложенный анализ. Найди слабые места, противоречия и пропущенные альтернативы. Предложи улучшения.',
      'Audit the proposed analysis. Identify weak spots, contradictions, and overlooked alternatives. Suggest concrete improvements.',
    );
    workflow.nodes[2].config.prompt = t(
      'Исходная задача: {{input}}\n\nАнализ:\n{{previous}}',
      'Original task: {{input}}\n\nAnalysis:\n{{previous}}',
    );
    workflow.nodes[3].color = 'blue';
    workflow.nodes[3].config.instructions = t(
      'Сформулируй итоговый ответ, учитывая задачу и замечания критика. Укажи ограничения и конкретные следующие действия.',
      'Produce the final synthesis incorporating the task and critic feedback. Highlight constraints and concrete next actions.',
    );
    workflow.nodes[3].config.prompt = t(
      'Задача: {{input}}\n\nКритика:\n{{previous}}',
      'Task: {{input}}\n\nCritique:\n{{previous}}',
    );
    workflow.links = workflow.nodes.slice(0, -1).map((item, i) => link(item.id, workflow.nodes[i + 1].id));
  } else if (type === 'perspectives') {
    workflow.title = t('Две точки зрения → общий вывод', 'Two Perspectives → Combined Synthesis');
    workflow.nodes = [
      node('input', 80, 260),
      node('transform', 390, 140, t('Возможности', 'Opportunities')),
      node('transform', 390, 380, t('Риски', 'Risks')),
      node('collect', 710, 260),
      node('output', 1030, 260),
    ];
    workflow.nodes[1].config.text = t(
      'Возможности и желаемый результат:\n{{input}}',
      'Opportunities and desired outcome:\n{{input}}',
    );
    workflow.nodes[2].config.text = t(
      'Риски и предположения, которые нужно проверить:\n{{input}}',
      'Risks and assumptions to verify:\n{{input}}',
    );
    workflow.links = [
      link(workflow.nodes[0].id, workflow.nodes[1].id),
      link(workflow.nodes[0].id, workflow.nodes[2].id),
      link(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      link(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      link(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'compaction') {
    workflow.title = t('Граф-компрессор контекста', 'Context Compressor Workflow');
    workflow.nodes = [
      node('input', 80, 260, t('Срез истории', 'History Slice')),
      node('transform', 390, 140, t('Цели и решения', 'Goals & Decisions')),
      node('transform', 390, 380, t('Файлы и открытые вопросы', 'Files & Open Questions')),
      node('collect', 710, 260, t('Сборка памяти', 'Memory Assembly')),
      node('output', 1030, 260, t('Сжатое резюме', 'Compressed Summary')),
    ];
    workflow.nodes[1].config.text = t(
      '## Цели и принятые решения\nИзвлечено из среза истории:\n{{input}}',
      '## Goals and Decisions\nExtracted from history slice:\n{{input}}',
    );
    workflow.nodes[2].config.text = t(
      '## Артефакты и следующие шаги\nПроверьте упомянутые файлы и незавершённые шаги из среза выше.',
      '## Artifacts and Next Steps\nReview referenced files and unfinished work from the slice above.',
    );
    workflow.nodes[4].config.text = t(
      '# Сжатая память сессии\n\n{{previous}}',
      '# Compressed Session Memory\n\n{{previous}}',
    );
    workflow.links = [
      link(workflow.nodes[0].id, workflow.nodes[1].id),
      link(workflow.nodes[0].id, workflow.nodes[2].id),
      link(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      link(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      link(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'verify_fix') {
    workflow.title = t('Код → Проверка → Правка (цикл)', 'Code → Verify → Fix (Loop)');
    const taskNode = node('input', 80, 240, t('Задача', 'Task'));
    const impl = node('agent', 380, 240, t('Исполнитель', 'Implementer'));
    impl.config.sessionMode = 'shared';
    impl.config.instructions = t(
      'Реализуй задачу или исправь замечания предыдущей проверки. Кратко перечисли изменения.',
      'Implement the task or resolve findings from the previous review. Briefly summarize the changes.',
    );
    impl.config.prompt = t(
      'Задача: {{input}}\n\nКонтекст и замечания:\n{{previous}}',
      'Task: {{input}}\n\nContext and feedback:\n{{previous}}',
    );
    const review = node('agent', 680, 240, t('Ревьюер / Тесты', 'Reviewer / Tests'));
    review.color = 'blue';
    review.config.sessionMode = 'shared';
    review.config.instructions = t(
      'Проверь решение. Если всё готово — начни ответ со слова PASS. Если нужны правки — напиши FAIL и список замечаний.',
      'Inspect the solution. If everything is ready, begin your response with PASS. Otherwise write FAIL followed by a list of issues.',
    );
    review.config.prompt = t(
      'Исходная задача: {{input}}\n\nРезультат на проверку:\n{{previous}}',
      'Original task: {{input}}\n\nCandidate output:\n{{previous}}',
    );
    const cond = node('condition', 980, 240, t('Проверка пройдена?', 'Checks Passed?'));
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 3;
    const out = node('output', 1300, 140, t('Готовый результат', 'Final Output'));
    out.config.text = '{{previous}}';
    workflow.nodes = [taskNode, impl, review, cond, out];
    workflow.links = [
      link(taskNode.id, impl.id),
      link(impl.id, review.id),
      link(review.id, cond.id),
      link(cond.id, out.id, 'true'),
      {
        ...link(cond.id, impl.id, 'false'),
        loop: true,
        dashed: true,
        label: t('Нет · повтор', 'No · retry'),
      },
    ];
  } else if (type === 'webhook_triage') {
    workflow.title = t('Webhook-триаж инцидентов', 'Webhook Incident Triage');
    const evt = node('input', 80, 240, t('Событие webhook', 'Webhook Event'));
    const clf = node('agent', 390, 240, t('Классификатор инцидента', 'Incident Classifier'));
    clf.config.responseFormat = 'json';
    clf.config.outputSchema =
      '{"type":"object","required":["severity","summary","action"],"properties":{"severity":{"type":"string","enum":["critical","warning","info"]},"summary":{"type":"string"},"action":{"type":"string"}}}';
    clf.config.yieldCheckOperator = 'json_path';
    clf.config.yieldCheckValue = 'summary';
    clf.config.maxTurns = 4;
    clf.config.instructions = t(
      'Оцени входящее webhook-событие. Верни JSON {"severity":"critical|warning|info","summary":"...","action":"..."}.',
      'Classify the incoming webhook event. Return JSON {"severity":"critical|warning|info","summary":"...","action":"..."}.',
    );
    clf.config.prompt = t('Событие: {{input}}', 'Event: {{input}}');
    const gate = node('condition', 710, 240, t('Критичный инцидент?', 'Critical Incident?'));
    gate.config.source = 'previous';
    gate.config.operator = 'json_path';
    gate.config.value = 'severity=critical';
    const escalate = node('output', 1050, 110, t('Экстренная эскалация', 'Emergency Escalation'));
    escalate.color = 'rose';
    escalate.config.text = t('КРИТИЧНЫЙ ИНЦИДЕНТ:\n{{previous}}', 'CRITICAL INCIDENT:\n{{previous}}');
    const normal = node('output', 1050, 360, t('Штатный журнал', 'Standard Log'));
    normal.config.text = t('Штатная обработка:\n{{previous}}', 'Standard handling:\n{{previous}}');
    workflow.nodes = [evt, clf, gate, escalate, normal];
    workflow.links = [
      link(evt.id, clf.id),
      link(clf.id, gate.id),
      link(gate.id, escalate.id, 'true'),
      link(gate.id, normal.id, 'false'),
    ];
  } else if (type === 'scheduled_monitor') {
    workflow.title = t('Циклический монитор со стоп-политикой', 'Cyclic Monitor with Stop Policy');
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 4,
      maxTokens: 30000,
      maxDurationSeconds: 180,
      maxToolErrors: 3,
      goalOperator: 'contains',
      goalValue: 'STATUS: OK',
      onLimit: 'completed',
    });
    const goal = node('input', 80, 240, t('Цель мониторинга', 'Monitoring Target'));
    const checker = node('agent', 390, 240, t('Агент проверки', 'Check Agent'));
    checker.config.sessionMode = 'shared';
    checker.config.maxTurns = 5;
    checker.config.tools = ['fetch_url'];
    checker.config.instructions = t(
      'Проверь указанный ресурс или сервис. Если всё в порядке, верни "STATUS: OK" и краткую сводку. Если есть проблема, укажи "STATUS: RETRY" и детали.',
      'Check the target resource or service. If healthy, return "STATUS: OK" with a short summary. Otherwise return "STATUS: RETRY" with details.',
    );
    checker.config.prompt = t(
      'Цель: {{input}}\n\nПредыдущая проверка:\n{{previous}}',
      'Target: {{input}}\n\nPrevious check:\n{{previous}}',
    );
    const cond = node('condition', 710, 240, t('Статус в норме?', 'Status Healthy?'));
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'STATUS: OK';
    cond.config.maxIterations = 3;
    const out = node('output', 1050, 140, t('Отчёт монитора', 'Monitor Report'));
    out.config.text = '{{previous}}';
    workflow.nodes = [goal, checker, cond, out];
    workflow.links = [
      link(goal.id, checker.id),
      link(checker.id, cond.id),
      link(cond.id, out.id, 'true'),
      {
        ...link(cond.id, checker.id, 'false'),
        loop: true,
        dashed: true,
        label: t('Нет · повтор', 'No · retry'),
      },
    ];
  } else if (type === 'codemode_research') {
    workflow.title = t('Code Mode синтез по базе знаний', 'Code Mode Knowledge Base Synthesis');
    const req = node('input', 80, 240, t('Исследовательский запрос', 'Research Query'));
    const analyst = node('agent', 400, 240, t('Code Mode Аналитик', 'Code Mode Analyst'));
    analyst.color = 'blue';
    analyst.config.toolExecutionMode = 'codemode';
    analyst.config.maxTurns = 4;
    analyst.config.tools = ['knowledge_list', 'knowledge_read', 'calculator'];
    analyst.config.yieldCheckOperator = 'contains';
    analyst.config.yieldCheckValue = t('Вывод:', 'Conclusion:');
    analyst.config.instructions = t(
      'Используй Code Mode (`await tools.knowledge_list()`, `knowledge_read()`, `calculator()`), чтобы за один-два шага собрать факты и сформулировать ответ, начинающийся или содержащий секцию "Вывод:".',
      'Use Code Mode (`await tools.knowledge_list()`, `knowledge_read()`, `calculator()`) to gather facts in one or two steps and write an answer containing a "Conclusion:" section.',
    );
    analyst.config.prompt = t('Запрос: {{input}}', 'Query: {{input}}');
    const out = node('output', 740, 240, t('Синтезированный отчёт', 'Synthesized Report'));
    out.config.text = '{{previous}}';
    workflow.nodes = [req, analyst, out];
    workflow.links = [link(req.id, analyst.id), link(analyst.id, out.id)];
  } else if (type === 'archetype_companion') {
    workflow.title = t('Архетип: Личность / Компаньон', 'Archetype: Persona / Companion');
    const msgIn = node('input', 80, 240, t('Сообщение', 'Message'));
    const canon = node('memory_canon', 80, 60, 'Canon (SOUL.md)');
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text = t(
      '# Характер\n- Помни тон общения, договорённости и эволюцию контекста.\n- Не дублируй сухие заметки в духе wiki.',
      '# Persona\n- Remember conversation tone, agreements, and evolving context.\n- Do not duplicate dry wiki-style notes.',
    );
    const state = node('memory_state', 340, 60, t('State & Ledger (сцена)', 'State & Ledger (scene)'));
    state.config.memoryPushTokens = 500;
    const exp = node('memory_experiential', 600, 60, 'Experiential (Hindsight)');
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'dialogue';
    exp.config.memoryPushTokens = 700;
    const companion = node('agent', 400, 240, t('Личность / Компаньон', 'Persona / Companion'));
    companion.config.sessionMode = 'shared';
    companion.config.instructions = t(
      'Ты — внимательный персональный собеседник. Учитывай инварианты Canon, текущую сцену из State и ментальные модели опыта.',
      'You are an attentive personal companion. Ground responses in Canon invariants, current State scene, and Experiential mental models.',
    );
    companion.config.prompt = '{{input}}';
    const out = node('output', 740, 240, t('Ответ собеседника', 'Companion Reply'));
    out.config.text = '{{previous}}';
    workflow.nodes = [msgIn, canon, state, exp, companion, out];
    workflow.links = [
      link(msgIn.id, companion.id),
      makeMemoryLink(canon.id, companion.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, companion.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(exp.id, companion.id, 'memory_experiential', [
        'onBeforeStep',
        'stepTools',
        'onCycleComplete',
      ]),
      link(companion.id, out.id),
    ];
  } else if (type === 'archetype_code_worker') {
    workflow.title = t('Архетип: Инженерный воркер', 'Archetype: Engineering Worker');
    const taskIn = node('input', 80, 250, t('Инженерная задача', 'Engineering Task'));
    const canon = node('memory_canon', 80, 70, 'Canon (AGENTS.md)');
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text = t(
      '# Код-стайл и проверки\n- Перед выводом PASS проверь тесты и типы.\n- Истина — в текущей ветке и диффах.',
      '# Code Style & Verification\n- Run tests and type checks before outputting PASS.\n- Source of truth is the current branch and diffs.',
    );
    const wiki = node('memory_wiki', 360, 70, t('Living Wiki (ADR проекта)', 'Living Wiki (Project ADRs)'));
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 400;
    const state = node(
      'memory_state',
      640,
      70,
      t('State & Ledger (итерации)', 'State & Ledger (iterations)'),
    );
    state.config.memoryPushTokens = 500;
    const planner = node('agent', 360, 250, 'Planner');
    planner.config.instructions = t(
      'Изучи карту репозитория в Living Wiki и сформулируй минимальный план изменений.',
      'Inspect the repository map in Living Wiki and formulate a minimal change plan.',
    );
    planner.config.prompt = t('Задача: {{input}}', 'Task: {{input}}');
    const editor = node('agent', 660, 250, 'Edit & Verify');
    editor.color = 'blue';
    editor.config.sessionMode = 'shared';
    editor.config.instructions = t(
      'Реализуй правку или исправь замечания предыдущего прогона. Если все тесты и проверки пройдены — начни ответ с PASS, иначе FAIL и список блокеров.',
      'Implement the change or fix findings from the previous run. If all tests and checks pass, start your answer with PASS; otherwise start with FAIL and list blockers.',
    );
    editor.config.prompt = t(
      'Задача: {{input}}\n\nПлан / замечания:\n{{previous}}',
      'Task: {{input}}\n\nPlan / findings:\n{{previous}}',
    );
    const cond = node('condition', 960, 250, t('Тесты PASS?', 'Tests PASS?'));
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 4;
    const out = node('output', 1260, 140, t('Патч готов', 'Patch Ready'));
    out.config.text = '{{previous}}';
    workflow.nodes = [taskIn, canon, wiki, state, planner, editor, cond, out];
    workflow.links = [
      link(taskIn.id, planner.id),
      link(planner.id, editor.id),
      link(editor.id, cond.id),
      link(cond.id, out.id, 'true'),
      {
        ...link(cond.id, editor.id, 'false'),
        loop: true,
        dashed: true,
        label: t('Нет · повтор', 'No · retry'),
      },
      makeMemoryLink(canon.id, planner.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(wiki.id, planner.id, 'memory_wiki', ['onCycleBoot', 'stepTools']),
      makeMemoryLink(canon.id, editor.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, editor.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(wiki.id, editor.id, 'memory_wiki', ['onCycleComplete']),
    ];
  } else if (type === 'archetype_hybrid_mentor') {
    workflow.title = t(
      'Архетип: Гибрид Ментор (Личность + Код)',
      'Archetype: Hybrid Mentor (Persona + Code)',
    );
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 3,
      maxTokens: 40000,
      onLimit: 'completed',
    });
    const req = node('input', 80, 260, t('Запрос ученика', 'Student Query'));
    const canon = node('memory_canon', 80, 70, t('Canon (Правила ментора)', 'Canon (Mentor Rules)'));
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text = t(
      '# Ментор\n- Объясняй шаг за шагом.\n- Не смешивай профиль ученика с документацией репозитория.',
      '# Mentor\n- Explain step by step.\n- Keep learner profile separate from repository documentation.',
    );
    const state = node(
      'memory_state',
      340,
      70,
      t('State & Ledger (шаг урока)', 'State & Ledger (lesson step)'),
    );
    state.config.memoryPushTokens = 450;
    const exp = node(
      'memory_experiential',
      600,
      70,
      t('Experiential (опыт человека)', 'Experiential (user model)'),
    );
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'user_profile';
    exp.config.memoryPushTokens = 550;
    const wiki = node('memory_wiki', 860, 70, t('Living Wiki (устройство репо)', 'Living Wiki (repo map)'));
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 0;
    const rag = node('memory_rag', 1120, 70, t('Reference RAG (учебники)', 'Reference RAG (docs)'));
    rag.config.memoryBackend = 'local_bm25';
    const mentor = node('agent', 460, 260, t('Ментор / Напарник', 'Mentor / Pair'));
    mentor.config.sessionMode = 'shared';
    mentor.config.instructions = t(
      'Помоги по проекту: личный стиль и договорённости бери из Experiential, код/ADR — через Living Wiki и RAG, прогресс пиши в State.',
      'Help with the project: use Experiential for personal style and agreements, Living Wiki and RAG for code/ADRs, and State for current progress.',
    );
    mentor.config.prompt = '{{input}}';
    const out = node('output', 820, 260, t('Ответ ментора', 'Mentor Reply'));
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, exp, wiki, rag, mentor, out];
    workflow.links = [
      link(req.id, mentor.id),
      link(mentor.id, out.id),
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
    workflow.title = t('Архетип: Исследователь знаний', 'Archetype: Knowledge Researcher');
    const req = node('input', 80, 250, t('Тема исследования', 'Research Topic'));
    const canon = node('memory_canon', 80, 70, t('Canon (Критерии фактов)', 'Canon (Evidence Rules)'));
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text = t(
      '# Правила исследования\n- Любой тезис подтверждай источником из RAG.\n- Проверенные выводы фиксируй в Living Wiki.',
      '# Research Rules\n- Back every claim with a Reference RAG source.\n- Record verified findings in Living Wiki.',
    );
    const state = node(
      'memory_state',
      340,
      70,
      t('State & Ledger (гипотезы)', 'State & Ledger (hypotheses)'),
    );
    state.config.memoryPushTokens = 450;
    const rag = node('memory_rag', 600, 70, t('Reference RAG (корпус)', 'Reference RAG (corpus)'));
    rag.config.memoryBackend = 'local_bm25';
    const wiki = node('memory_wiki', 860, 70, t('Living Wiki (синтез)', 'Living Wiki (synthesis)'));
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 350;
    const search = node('agent', 360, 250, 'Search & Extract');
    search.config.instructions = t(
      'Найди релевантные источники через Reference RAG и сохрани проверенные факты для синтеза.',
      'Find relevant sources via Reference RAG and gather verified facts for synthesis.',
    );
    search.config.prompt = t(
      'Тема: {{input}}\n\nПредыдущие замечания:\n{{previous}}',
      'Topic: {{input}}\n\nPrevious notes:\n{{previous}}',
    );
    const synth = node('agent', 680, 250, 'Synthesize & Critique');
    synth.color = 'blue';
    synth.config.instructions = t(
      'Собери синтез в Living Wiki с цитатами. Если источников достаточно — начни ответ с VERIFIED, иначе NEED_MORE и перечисли пробелы.',
      'Compile a cited synthesis in Living Wiki. If evidence is sufficient, start with VERIFIED; otherwise start with NEED_MORE and list gaps.',
    );
    synth.config.prompt = t(
      'Тема: {{input}}\n\nСобранные факты:\n{{previous}}',
      'Topic: {{input}}\n\nCollected facts:\n{{previous}}',
    );
    const gate = node('condition', 980, 250, t('Достаточно фактов?', 'Sufficient Evidence?'));
    gate.config.source = 'previous';
    gate.config.operator = 'contains';
    gate.config.value = 'VERIFIED';
    gate.config.maxIterations = 3;
    const out = node('output', 1280, 140, t('Итоговый отчёт', 'Final Report'));
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, rag, wiki, search, synth, gate, out];
    workflow.links = [
      link(req.id, search.id),
      link(search.id, synth.id),
      link(synth.id, gate.id),
      link(gate.id, out.id, 'true'),
      {
        ...link(gate.id, search.id, 'false'),
        loop: true,
        dashed: true,
        label: t('Нет · повтор', 'No · retry'),
      },
      makeMemoryLink(canon.id, search.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, search.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(rag.id, search.id, 'memory_rag', ['stepTools']),
      makeMemoryLink(canon.id, synth.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, synth.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
      makeMemoryLink(wiki.id, synth.id, 'memory_wiki', ['onBeforeStep', 'stepTools', 'onCycleComplete']),
    ];
  } else {
    workflow.title = t('Разбор по условию', 'Conditional Triage');
    workflow.nodes = [
      node('input', 100, 260),
      node('condition', 440, 260),
      node('output', 820, 100, t('Нужен анализ', 'Needs Analysis')),
      node('output', 820, 420, t('Прямой ответ', 'Direct Reply')),
    ];
    workflow.nodes[1].config.source = 'input';
    workflow.nodes[1].config.value = '?';
    workflow.nodes[2].config.text = t(
      'В задаче есть вопрос. Уточните исходные данные: {{input}}',
      'The task contains a question. Clarify the source inputs: {{input}}',
    );
    workflow.nodes[3].config.text = t('Задача принята: {{input}}', 'Task accepted: {{input}}');
    workflow.links = [
      link(workflow.nodes[0].id, workflow.nodes[1].id),
      link(workflow.nodes[1].id, workflow.nodes[2].id, 'true'),
      link(workflow.nodes[1].id, workflow.nodes[3].id, 'false'),
    ];
  }
  return workflow;
}
