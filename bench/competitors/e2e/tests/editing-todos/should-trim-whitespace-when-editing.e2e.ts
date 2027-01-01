import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Editing Todos", () => {
  test("should trim whitespace when editing", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Original task");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Original task$/ })).toBeVisible();
    await screen.locator(".todo-list li label").dblclick();
    await screen.locator(".todo-list li .edit").fill("   Edited task   ");
    await expect(screen.locator(".todo-list li .edit")).toHaveValue("   Edited task   ");
    await screen.locator(".todo-list li .edit").press("Enter");
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Edited task$/ })).toBeVisible();
  });
});
