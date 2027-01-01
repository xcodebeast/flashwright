import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Editing Todos", () => {
  test("should-cancel-edit-on-escape", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Original text");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Original text$/ })).toBeVisible();
    await screen.locator(".todo-list li label").dblclick();
    await expect(screen.locator(".todo-list li .edit")).toHaveValue("Original text");
    await screen.locator(".todo-list li .edit").fill("Modified text");
    await screen.locator(".todo-list li .edit").press("Escape");
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Original text$/ })).toBeVisible();
  });
});
