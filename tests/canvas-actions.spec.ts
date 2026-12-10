import { expect, test, type Page } from '@playwright/test';
import { type Diagram, emptyDiagram, makeNode, STORAGE_KEY } from '../shared/workflow';
import { templateDiagram } from '../shared/templates';

async function seed(page: Page, graph: Diagram) {
  await page.addInitScript(({ graph, key }) => localStorage.setItem(key, JSON.stringify({ graph })), {
    graph,
    key: STORAGE_KEY,
  });
  await page.goto('/');
  await expect(page.locator('.element')).toHaveCount(graph.nodes.length);
}

async function graph(page: Page): Promise<Diagram> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).graph, STORAGE_KEY);
}

async function rightClickLink(page: Page, index: number) {
  // Horizontal SVG paths have zero geometric height; click the rendered stroke instead of its box.
  const point = await page
    .locator('.link-hit')
    .nth(index)
    .evaluate((element) => {
      const path = element as SVGPathElement;
      const local = path.getPointAtLength(path.getTotalLength() / 2);
      return {
        x: new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM()!).x,
        y: new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM()!).y,
      };
    });
  await page.mouse.click(point.x, point.y, { button: 'right' });
}

async function choose(page: Page, name: string) {
  const search = page.getByRole('textbox', { name: 'Найти тип узла' });
  await expect(search).toBeFocused();
  await search.fill(name);
  await search.press('Enter');
  await expect(page.locator('app-canvas-menu')).toHaveCount(0);
}

test('creates at the pointer at changed zoom and keeps menu shortcuts away from the graph', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  const canvas = (await page.locator('.canvas').boundingBox())!;
  const point = { x: canvas.x + 180, y: canvas.y + 180 };
  await page.mouse.dblclick(point.x, point.y);
  await choose(page, 'Контекст');
  const box = (await page.locator('.element').boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - point.x)).toBeLessThan(6);
  expect(Math.abs(box.y + box.height / 2 - point.y)).toBeLessThan(6);
  await page.locator('.element').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Дублировать' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.element.selected')).toHaveCount(1);
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Дублировать' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.click(canvas.x + canvas.width - 12, canvas.y + canvas.height - 100, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Добавить узел' }).click();
  const menu = (await page.locator('.canvas-menu').boundingBox())!;
  expect(menu.x + menu.width).toBeLessThanOrEqual(1440 - 10);
  expect(menu.y + menu.height).toBeLessThanOrEqual(960 - 10);
  await page.getByRole('textbox', { name: 'Найти тип узла' }).fill('неизвестный');
  await page.keyboard.press('Delete');
  await expect(page.locator('.element')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Найти тип узла' }).fill('Решение');
  await page.screenshot({ path: testInfo.outputPath('quick-node-menu.png') });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.element')).toHaveCount(2);
});

test('builds five steps on canvas, inserts a step, and restores deleted connections in one undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить первый узел', exact: true }).click();
  await choose(page, 'Задача');
  for (const type of ['Контекст', 'AI-узел', 'Ожидание', 'Результат']) {
    await page.locator('.element.selected .node-next').click();
    await expect(page.getByRole('menuitem', { name: /^Задача/ })).toHaveCount(0);
    await choose(page, type);
  }
  await expect(page.locator('.element')).toHaveCount(5);
  await expect(page.locator('.link')).toHaveCount(4);
  await page.keyboard.press('f');
  const before = await graph(page);
  await rightClickLink(page, 1);
  await page.getByRole('menuitem', { name: 'Вставить шаг в связь' }).click();
  await expect(page.getByRole('menuitem', { name: /^Результат|^Решение|^Задача/ })).toHaveCount(0);
  await choose(page, 'Контекст');
  await expect(page.locator('.element')).toHaveCount(6);
  await expect(page.locator('.link')).toHaveCount(5);
  const inserted = await graph(page);
  const added = inserted.nodes.at(-1)!;
  expect(inserted.links.find((link) => link.id === before.links[1].id)).toMatchObject({
    from: before.links[1].from,
    to: added.id,
  });
  expect(inserted.links.at(-1)).toMatchObject({ from: added.id, to: before.links[1].to, output: 'default' });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element')).toHaveCount(5);
  expect(await graph(page)).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  await page.locator(`.element[data-node-id="${added.id}"]`).click();
  await page.getByRole('button', { name: 'Удалить выделение', exact: true }).click();
  await expect(page.locator('.link')).toHaveCount(3);
  await page.getByRole('button', { name: 'Отменить удаление', exact: true }).click();
  await expect(page.locator('.link')).toHaveCount(5);
  expect(await graph(page)).toEqual(inserted);
});

test('adds the selected condition branch and preserves branch metadata when inserting and bypassing', async ({
  page,
}) => {
  const original = templateDiagram('decision');
  await seed(page, original);
  const condition = page.locator('.element[data-type="condition"]');
  await condition.click();
  await condition.getByRole('button', { name: /^Добавить шаг в ветку Нет/ }).click();
  await choose(page, 'Контекст');
  const branchGraph = await graph(page);
  const added = branchGraph.nodes.at(-1)!;
  expect(branchGraph.links.at(-1)).toMatchObject({
    from: original.nodes[1].id,
    to: added.id,
    output: 'false',
    label: 'Нет',
  });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('f');
  await page.locator('.link-group').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Вставить шаг в связь' }).click();
  await choose(page, 'Ожидание');
  const split = await graph(page);
  const wait = split.nodes.at(-1)!;
  expect(split.links.find((link) => link.id === original.links[1].id)).toMatchObject({
    output: 'true',
    label: 'Да',
    to: wait.id,
  });
  await page.locator(`.element[data-node-id="${wait.id}"]`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Удалить и соединить соседей', exact: true }).click();
  expect(await graph(page)).toEqual(original);
  await page.getByRole('button', { name: 'Отменить удаление' }).click();
  expect(await graph(page)).toEqual(split);
  await condition.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Удалить и соединить соседей' })).toHaveCount(0);
});

test('drags output to an existing node or empty space and cancels unfinished connections', async ({
  page,
}) => {
  const original = emptyDiagram();
  original.nodes = [makeNode('input', 120, 200), makeNode('context', 600, 200)];
  await page.setViewportSize({ width: 1600, height: 960 });
  await seed(page, original);
  const port = (await page.locator('.element').first().locator('.output-port').boundingBox())!;
  const target = (await page.locator('.element').last().boundingBox())!;
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 80, target.y + 50, { steps: 8 });
  await expect(page.locator('.connection-preview')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.link')).toHaveCount(1);
  await expect(page.locator('.connection-preview')).toHaveCount(0);
  const canvas = (await page.locator('.canvas').boundingBox())!;
  const secondPort = (await page.locator('.element').last().locator('.output-port').boundingBox())!;
  await page.mouse.move(secondPort.x + secondPort.width / 2, secondPort.y + secondPort.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 120, canvas.y + canvas.height - 150, { steps: 8 });
  await page.mouse.up();
  await choose(page, 'Результат');
  await expect(page.locator('.link')).toHaveCount(2);
  await page.keyboard.press('f');
  const nextPort = (await page.locator('.element').first().locator('.output-port').boundingBox())!;
  await page.mouse.move(nextPort.x + nextPort.width / 2, nextPort.y + nextPort.height / 2);
  await page.mouse.down();
  await page.mouse.move(nextPort.x + 100, nextPort.y + 120, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.connection-preview')).toHaveCount(0);
  await expect(page.locator('app-canvas-menu')).toHaveCount(0);
  await expect(page.locator('.link')).toHaveCount(2);
});

test('supports node menus and creation using visible controls on touch screens', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    baseURL: 'http://127.0.0.1:4201',
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить первый узел', exact: true }).tap();
  await page.getByRole('menuitem', { name: /^Задача/ }).tap();
  await page.locator('.element.selected .node-next').tap();
  await page.getByRole('menuitem', { name: /^Контекст/ }).tap();
  await page.getByRole('button', { name: 'Действия с узлом', exact: true }).tap();
  const menu = (await page.locator('.canvas-menu').boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(10);
  expect(menu.x + menu.width).toBeLessThanOrEqual(380);
  expect(menu.y + menu.height).toBeLessThanOrEqual(834);
  await page.screenshot({ path: testInfo.outputPath('mobile-node-actions.png') });
  await page.getByRole('menuitem', { name: 'Дублировать' }).tap();
  await expect(page.locator('.element')).toHaveCount(3);
  await page.getByRole('button', { name: 'Действия с узлом', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Настроить узел' }).tap();
  await expect(page.locator('.inspector')).toHaveClass(/open/);
  await page.getByRole('textbox', { name: 'Название узла', exact: true }).fill('Новая мысль');
  await page.getByRole('button', { name: 'Закрыть свойства' }).tap();
  await page.getByRole('button', { name: 'Удалить выделение', exact: true }).tap();
  await page.getByRole('button', { name: 'Отменить удаление' }).tap();
  await expect(page.locator('.element')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await context.close();
});

test('renames and deletes a connection without triggering stale undo after a later edit', async ({
  page,
}) => {
  const original = templateDiagram('starter');
  await seed(page, original);
  await page.locator('.element').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Переименовать' }).click();
  await page.getByRole('textbox', { name: 'Редактировать название узла' }).fill('Уточнение');
  await page.keyboard.press('Enter');
  await expect(page.locator('.thinking-node-label').nth(1)).toHaveText('Уточнение');
  await rightClickLink(page, 0);
  await page.getByRole('menuitem', { name: 'Удалить связь', exact: true }).click();
  await expect(page.locator('.link')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Отменить удаление' })).toBeVisible();
  await page.getByRole('button', { name: 'Добавить: Ожидание', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Отменить удаление' })).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.link')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.link')).toHaveCount(2);
});
