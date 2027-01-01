import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Editing Todos", () => {
  test("should edit todo by double-clicking", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Buy milk");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy milk$/ })).toBeVisible();
    await screen.locator(".todo-list li label").dblclick();
    await expect(screen.locator(".todo-list li .edit")).toBeVisible();
    await expect(screen.locator(".todo-list li .edit")).toHaveValue("Buy milk");
    await screen.locator(".todo-list li .edit").fill("Buy organic milk");
    await screen.locator(".todo-list li .edit").press("Enter");
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy organic milk$/ })).toBeVisible();
  });
});
