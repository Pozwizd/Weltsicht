import { expect, test, type Page } from '@playwright/test';
import {
  emptyDiagram,
  makeLink,
  makeNode,
  STORAGE_KEY,
  type Diagram,
  type RunState,
} from '../shared/workflow';
import { templateDiagram } from '../shared/templates';

test('human decisions remain accessible on a narrow touch screen', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    baseURL: 'http://127.0.0.1:4201',
  });
  const page = await context.newPage();
  const graph = emptyDiagram();
  graph.nodes = [
    makeNode('input', 80, 100),
    makeNode('approval', 80, 260),
    makeNode('output', 80, 420),
    makeNode('output', 340, 420),
  ];
  graph.links = [
    makeLink(graph.nodes[0].id, graph.nodes[1].id),
    makeLink(graph.nodes[1].id, graph.nodes[2].id, 'true'),
    makeLink(graph.nodes[1].id, graph.nodes[3].id, 'false'),
  ];
  await importGraph(page, graph);
  await start(page, 'Подтвердить план на телефоне');
  await expect(page.getByLabel('Решение человека')).toBeVisible();
  await page.getByRole('textbox', { name: 'Комментарий к решению' }).fill('Можно продолжать');
  await page.getByRole('button', { name: 'Да, продолжить', exact: true }).tap();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await page.getByRole('button', { name: 'Результат', exact: true }).tap();
  await expect(page.locator('.result-output')).toContainText('Можно продолжать');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-human-result.png') });
  await context.close();
});

async function importGraph(page: Page, graph: Diagram) {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'graph.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await expect(page.locator('.element')).toHaveCount(graph.nodes.length);
}
async function start(page: Page, input: string) {
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill(input);
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
}
async function currentRun(page: Page): Promise<RunState> {
  const id = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).runId, STORAGE_KEY);
  return (await page.request.get(`/api/runs/${id}`)).json();
}

test('collects independent perspectives once and shows their actual inputs on the canvas', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: /Две точки зрения → общий вывод/ }).click();
  await start(page, 'Выбрать направление проекта');
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await expect(page.locator('.step-list > button')).toHaveCount(5);
  await page.locator('.step-list button').filter({ hasText: 'Сбор результатов' }).click();
  await expect(page.locator('.input-artifact')).toHaveCount(2);
  await expect(page.locator('app-run-step')).toContainText('Возможности и желаемый результат');
  await expect(page.locator('app-run-step')).toContainText('Риски и предположения');
  const run = await currentRun(page);
  expect(run.steps.filter((step) => step.type === 'collect')).toHaveLength(1);
  expect(run.steps.find((step) => step.type === 'collect')?.artifact?.kind).toBe('bundle');
  await page.getByRole('button', { name: 'Показать весь граф', exact: true }).click();
  await page.locator('.element[data-type=collect]').click();
  await expect(page.locator('.node-port-summary')).toContainText('несколько ветвей');
  await page.getByRole('button', { name: 'Результат выбранного узла' }).click();
  await expect(page.locator('.input-artifact')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('collector-trace.png') });
});

test('persists human approval across reload and continues along the selected branch', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const graph = emptyDiagram();
  graph.nodes = [
    makeNode('input', 50, 260),
    makeNode('approval', 380, 260),
    makeNode('output', 710, 100, 'Публикация'),
    makeNode('output', 710, 420, 'Доработка'),
  ];
  graph.nodes[1].config.text = 'Готов ли вывод?\n{{previous}}';
  graph.nodes[2].config.text = 'Принято: {{previous}}';
  graph.nodes[3].config.text = 'На доработку: {{previous}}';
  graph.links = [
    makeLink(graph.nodes[0].id, graph.nodes[1].id),
    makeLink(graph.nodes[1].id, graph.nodes[2].id, 'true'),
    makeLink(graph.nodes[1].id, graph.nodes[3].id, 'false'),
  ];
  await importGraph(page, graph);
  await start(page, 'Предложенный план');
  await expect(page.getByLabel('Решение человека')).toContainText('Предложенный план');
  const before = await currentRun(page);
  await page.reload();
  await expect(page.locator('.runtime-badge')).toHaveClass(/online/);
  await page.locator('.run-graph').click();
  await expect(page.getByLabel('Решение человека')).toBeVisible();
  expect((await currentRun(page)).pending?.id).toBe(before.pending?.id);
  await page
    .getByRole('textbox', { name: 'Комментарий к решению' })
    .fill('Нужны дополнительные доказательства');
  await page.screenshot({ path: testInfo.outputPath('human-decision.png') });
  await page.getByRole('button', { name: 'Нет, другая ветка', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await expect(page.locator('.step-list')).toContainText('Доработка');
  await expect(page.locator('.step-list')).not.toContainText('Публикация');
  await page.getByRole('button', { name: 'Результат', exact: true }).click();
  await expect(page.locator('.result-output')).toContainText('Нужны дополнительные доказательства');
  expect((await currentRun(page)).decisions).toHaveLength(1);
});

test('replays from a selected step and compares immutable results between versions', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  const graph = templateDiagram('perspectives');
  await importGraph(page, graph);
  await start(page, 'Одна исходная задача');
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  const parent = await currentRun(page);
  await page.getByRole('button', { name: 'Показать весь граф', exact: true }).click();
  await page.locator('.element[data-type=output]').click();
  await page
    .getByRole('textbox', { name: 'Шаблон результата', exact: true })
    .fill('Пересмотренный вывод:\n{{previous}}');
  await page.locator('.step-list button').last().click();
  await page.getByRole('button', { name: 'Повторить отсюда', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await expect.poll(async () => (await currentRun(page)).parentRunId).toBe(parent.id);
  const replay = await currentRun(page);
  expect(replay.steps.filter((step) => step.reusedFrom)).toHaveLength(4);
  expect(replay.revision).toBe(2);
  await page.getByRole('button', { name: 'Сравнить', exact: true }).click();
  await expect(page.locator('app-run-comparison')).toContainText('Пересмотренный вывод');
  await expect(page.locator('.comparison-head')).toContainText('v1');
  await expect(page.locator('.comparison-head')).toContainText('v2');
  await expect(page.locator('.comparison-step.changed')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('run-comparison.png') });
  const savedParent: RunState = await (await page.request.get(`/api/runs/${parent.id}`)).json();
  expect(savedParent.output).toBe(parent.output);
  expect(savedParent.output).not.toContain('Пересмотренный');
});

test('saves a selected fragment, restores the library, and inserts independent copies with their connections', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const graph = templateDiagram('perspectives');
  await importGraph(page, graph);
  const left = page.locator('.element').nth(1);
  const join = page.locator('.element').nth(3);
  await left.click();
  await join.click({ modifiers: ['Shift'] });
  await expect(page.locator('.element.selected')).toHaveCount(2);
  const name = `Оценка и сбор ${Date.now()}`;
  await page.getByRole('textbox', { name: 'Название приёма', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Сохранить приём', exact: true }).click();
  await expect(page.locator('.fragment-card')).toContainText(name);
  await page.reload();
  await page.getByRole('button', { name: /Мои приёмы/ }).click();
  await page.locator('.fragment-card').filter({ hasText: name }).getByRole('button').first().click();
  await expect(page.locator('.element')).toHaveCount(7);
  await expect(page.locator('.link')).toHaveCount(6);
  await expect(page.locator('.element.selected')).toHaveCount(2);
  const inserted = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!).graph as Diagram,
    STORAGE_KEY,
  );
  expect(new Set(inserted.nodes.map((node) => node.id)).size).toBe(7);
  expect(inserted.links.at(-1)?.targetPort).toBe('items');
  await page.keyboard.press('Delete');
  await expect(page.locator('.element')).toHaveCount(5);
  await expect(page.locator('.link')).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element')).toHaveCount(7);
  await expect(page.locator('.link')).toHaveCount(6);
  await page.screenshot({ path: testInfo.outputPath('fragment-library.png') });
});

test('selects by rectangle, drags the whole selection, and duplicates internal links atomically', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const graph = templateDiagram('starter');
  await importGraph(page, graph);
  const first = (await page.locator('.element').nth(1).boundingBox())!;
  const last = (await page.locator('.element').nth(2).boundingBox())!;
  await page.mouse.move(first.x - 20, first.y - 20);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width + 20, last.y + last.height + 20, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.element.selected')).toHaveCount(2);
  const before = await page.locator('.element').nth(1).getAttribute('style');
  const box = (await page.locator('.element').nth(1).boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 110, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.element').nth(1)).not.toHaveAttribute('style', before!);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element').nth(1)).toHaveAttribute('style', before!);
  await page.locator('.element').nth(1).click();
  await page
    .locator('.element')
    .nth(2)
    .click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+d');
  await expect(page.locator('.element')).toHaveCount(5);
  await expect(page.locator('.link')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element')).toHaveCount(3);
  await expect(page.locator('.link')).toHaveCount(2);
});

test('aligns DAG layout and runs batch evaluation in Проверка tab', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const graph = templateDiagram('perspectives');
  graph.nodes = graph.nodes.map((node) => ({ ...node, x: 100, y: 100 }));
  await importGraph(page, graph);

  await page.getByRole('button', { name: 'Выровнять граф' }).click();
  const aligned = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!).graph as Diagram,
    STORAGE_KEY,
  );
  for (const link of aligned.links) {
    const from = aligned.nodes.find((n) => n.id === link.from)!;
    const to = aligned.nodes.find((n) => n.id === link.to)!;
    expect(from.x).toBeLessThan(to.x);
  }

  await importGraph(page, templateDiagram('starter'));
  await page.getByRole('button', { name: 'Журнал выполнения' }).click();
  await page.getByRole('button', { name: 'Проверка', exact: true }).click();
  await page.getByRole('button', { name: '+ Добавить кейс' }).click();
  await page.getByLabel('Входная задача кейса').fill('Проверка пакета альфа');
  await page.getByLabel('Правило проверки').selectOption('contains');
  await page.getByLabel('Ожидаемая подстрока').fill('альфа');
  await page.getByRole('button', { name: 'Прогнать набор' }).click();

  await expect(page.locator('.eval-batch-header')).toContainText('Пройдено 1 из 1');
  await page.locator('.eval-results').getByRole('button', { name: 'Открыть запуск' }).click();
  await expect(page.locator('app-run-step')).toContainText('альфа');
});

test('edits draft output during human approval pause and propagates edited text', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const graph = templateDiagram('starter');
  const outReject = {
    ...structuredClone(graph.nodes[2]),
    id: 'out-reject-node',
    x: 780,
    y: 420,
    label: 'Отклонено',
  };
  graph.nodes[1] = {
    ...graph.nodes[1],
    type: 'approval',
    kind: 'decision',
    color: 'amber',
    label: 'Проверка человеком',
    config: {
      ...graph.nodes[1].config,
      text: 'Проверьте текст:\n{{previous}}',
      seconds: 0,
    },
  };
  graph.nodes[2] = {
    ...graph.nodes[2],
    y: 120,
    config: { ...graph.nodes[2].config, text: 'Итог: {{previous}}' },
  };
  graph.nodes.push(outReject);
  graph.links[1] = { ...graph.links[1], output: 'true', label: 'Да' };
  graph.links.push({
    ...structuredClone(graph.links[1]),
    id: 'link-approval-false',
    to: outReject.id,
    output: 'false',
    label: 'Нет',
  });

  await importGraph(page, graph);
  await page.getByRole('button', { name: 'Журнал выполнения' }).click();
  await page.getByLabel('Входная задача').fill('Первичный черновик');
  await page.getByRole('button', { name: 'Выполнить' }).click();

  await expect(page.locator('.human-request')).toBeVisible();
  const draftBox = page.getByLabel('Текст для следующего шага');
  await expect(draftBox).toHaveValue('Первичный черновик');
  await draftBox.fill('Отредактированный финальный текст');
  await page.getByLabel('Комментарий к решению').fill('Утверждено');
  await page.getByRole('button', { name: 'Да, продолжить' }).click();

  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await page.getByRole('button', { name: 'Результат', exact: true }).click();
  await expect(page.locator('.result-output')).toContainText('Итог: Отредактированный финальный текст');
  await page.getByRole('button', { name: 'Шаги', exact: true }).click();
  await page.locator('.step-list button', { hasText: 'Проверка человеком' }).click();
  await expect(page.locator('app-run-step')).toContainText('Текст отредактирован человеком');
});

test('loads Verify-Fix loop template, configures maxIterations, and executes a bounded approval loop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: /Код → Проверка → Правка \(цикл\)/ }).click();
  await expect(page.locator('.element')).toHaveCount(5);
  await expect(page.locator('.link-group.loop-link')).toHaveCount(1);

  await page.locator('.element', { hasText: 'Проверка пройдена?' }).click();
  const maxIterInput = page.getByLabel('Максимум итераций цикла');
  await maxIterInput.fill('4');
  await maxIterInput.press('Tab');
  await expect(maxIterInput).toHaveValue('4');

  await page.getByRole('button', { name: 'Выровнять граф' }).click();
  await expect(page.locator('.element')).toHaveCount(5);

  const loopGraph = emptyDiagram();
  loopGraph.title = 'Цикл подтверждения';
  const inputNode = makeNode('input', 80, 240, 'Старт');
  const workNode = makeNode('transform', 380, 240, 'Подготовка');
  workNode.config.text = 'Версия для проверки: {{previous}}';
  const approvalNode = makeNode('approval', 680, 240, 'Ревью');
  approvalNode.config.text = 'Утвердить?\n{{previous}}';
  approvalNode.config.seconds = 0;
  approvalNode.config.maxIterations = 2;
  const outputNode = makeNode('output', 980, 140, 'Финал');
  outputNode.config.text = 'Принято: {{previous}}';
  loopGraph.nodes = [inputNode, workNode, approvalNode, outputNode];
  loopGraph.links = [
    makeLink(inputNode.id, workNode.id),
    makeLink(workNode.id, approvalNode.id),
    makeLink(approvalNode.id, outputNode.id, 'true'),
    { ...makeLink(approvalNode.id, workNode.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
  ];

  await importGraph(page, loopGraph);
  await start(page, 'Первая попытка');

  await expect(page.locator('.human-request')).toBeVisible();
  await page.getByLabel('Комментарий к решению').fill('Нужно уточнить');
  await page.getByRole('button', { name: 'Нет, другая ветка' }).click();

  await expect(page.locator('.human-request pre')).toContainText('Нужно уточнить');
  await page.getByLabel('Комментарий к решению').fill('');
  await page.getByRole('button', { name: 'Да, продолжить' }).click();

  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await page.getByRole('button', { name: 'Шаги', exact: true }).click();
  await expect(page.locator('.step-list')).toContainText('#1');
  await expect(page.locator('.step-list')).toContainText('#2');
});

test('supports json_path condition operator in UI inspector and runtime execution', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await importGraph(page, templateDiagram('decision'));

  await page.locator('.element', { hasText: 'Решение' }).click();
  await page.getByLabel('Оператор условия').selectOption('json_path');
  await page.getByLabel('Значение условия').fill('status=done');

  await start(page, '{"status":"done","task":"ok"}');
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await page.getByRole('button', { name: 'Шаги', exact: true }).click();
  await expect(page.locator('.step-list')).toContainText('Нужен анализ');
});

test('supports Evals v2 json_schema rule and A/B comparison across saved workflow revisions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  const graph = templateDiagram('starter');
  graph.nodes[2].config.text = '{"ok":true,"task":"{{input}}"}';
  await importGraph(page, graph);

  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.getByRole('textbox', { name: 'Название графа' }).fill('Eval v2 v2');
  await page.getByRole('textbox', { name: 'Название графа' }).press('Tab');
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.getByRole('button', { name: 'Журнал выполнения' }).click();
  await page.getByRole('button', { name: 'Проверка', exact: true }).click();

  await page.getByRole('button', { name: '+ Добавить кейс' }).click();
  await page.getByLabel('Входная задача кейса').fill('test-payload');
  await page.getByLabel('Правило проверки').selectOption('json_schema');
  await page.getByLabel('Ожидаемое значение проверки').fill('{"type":"object","required":["ok","task"]}');
  await page.getByRole('button', { name: 'Прогнать набор' }).click();
  await expect(page.locator('.eval-batch-header').first()).toContainText('Пройдено 1 из 1');

  await page.locator('.eval-panel details.schedule-advanced summary').click();
  await page.getByLabel('Версия графа для проверки').selectOption('1');
  await page.getByRole('button', { name: 'Прогнать набор' }).click();

  const matrix = page.getByLabel('Сравнение прогонов A/B');
  await expect(matrix).toBeVisible();
  await expect(matrix).toContainText('v1');
  await expect(matrix).toContainText('v2');
  await expect(matrix).toContainText('A: ✓');
  await expect(matrix).toContainText('B: ✓');
});

test('persists AI node Code Mode, maxTurns, and onYield settings plus Session mode controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');

  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await page.getByLabel('Режим вызова инструментов').selectOption('codemode');
  const maxTurnsInput = page.getByLabel('Лимит раундов инструментов');
  await maxTurnsInput.fill('4');
  await maxTurnsInput.press('Tab');
  await page.getByLabel('Оператор проверки ответа').selectOption('regex');
  await page.getByLabel('Условие проверки ответа').fill('VERIFIED_[0-9]+');
  await page.getByLabel('Условие проверки ответа').press('Tab');

  await expect(page.locator('.thinking-node-summary')).toContainText('Code Mode');

  await page.reload();
  await page.locator('.element').click();
  await expect(page.getByLabel('Режим вызова инструментов')).toHaveValue('codemode');
  await expect(page.getByLabel('Лимит раундов инструментов')).toHaveValue('4');
  await expect(page.getByLabel('Оператор проверки ответа')).toHaveValue('regex');
  await expect(page.getByLabel('Условие проверки ответа')).toHaveValue('VERIFIED_[0-9]+');

  await page.getByRole('button', { name: 'Журнал выполнения' }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('button', { name: '+ Новая сессия', exact: true }).click();
  await page.getByLabel('Название сессии').fill('Code Mode UI');
  await page.getByLabel('Режим инструментов при создании').selectOption('codemode');
  await page.getByLabel('Лимит раундов при создании').fill('3');
  await page.getByRole('button', { name: 'Создать сессию', exact: true }).click();

  await expect(page.getByLabel('Режим инструментов сессии')).toHaveValue('codemode');
  await expect(page.getByLabel('Лимит раундов сессии')).toHaveValue('3');

  await page.getByLabel('Режим инструментов сессии').selectOption('tool_search');
  await page.reload();
  await page.getByRole('button', { name: 'Журнал выполнения' }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await expect(page.getByLabel('Режим инструментов сессии')).toHaveValue('tool_search');
  await expect(page.getByLabel('Лимит раундов сессии')).toHaveValue('3');
});

test('loads specialized agent templates, registers saved graph as AGENT tool, and shows MCP publish snippet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');

  // 1. Load specialized cyclic monitor template and verify stopPolicy + 0 validation issues
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await expect(page.locator('.template-card')).toHaveCount(13);
  await page.getByRole('button', { name: /Циклический монитор со стоп-политикой/ }).click();
  await expect(page.getByLabel('Макс. циклов агента')).toHaveValue('4');
  await expect(page.getByLabel('Стоп-сигнал в ответе')).toHaveValue('STATUS: OK');
  await page.getByRole('button', { name: 'Проверить граф', exact: true }).click();
  await expect(page.getByLabel('Замечания к графу')).toHaveCount(0);

  // 2. Save current graph -> another graph sees workflow__<id> with AGENT badge
  const slug = `mon-${Date.now().toString(36)}`;
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  // Publish and check MCP (/mcp) snippet tab
  await page.getByLabel('Адрес API (slug)').fill(slug);
  await page.getByRole('button', { name: 'Опубликовать API', exact: true }).click();
  const publishPanel = page.locator('.publish-panel');
  await expect(publishPanel.locator('.publish-snippet')).toContainText(`/api/published/${slug}/run`);
  await publishPanel.getByRole('button', { name: 'MCP (/mcp)', exact: true }).click();
  await expect(publishPanel.locator('.publish-snippet')).toContainText(`/api/published/${slug}/mcp`);
  await expect(publishPanel.locator('.publish-snippet')).toContainText('"Authorization": "Bearer wl_');

  // Switch to a clean starter graph + AI node -> verify saved graph appears with AGENT badge
  await page.getByRole('button', { name: 'Новый граф', exact: true }).click();
  await page.locator('.confirm-dialog').getByRole('button', { name: 'Открыть граф', exact: true }).click();
  await page.getByRole('button', { name: 'Узлы мышления', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await expect(page.locator('.node-tools')).toContainText('AGENT');
});
