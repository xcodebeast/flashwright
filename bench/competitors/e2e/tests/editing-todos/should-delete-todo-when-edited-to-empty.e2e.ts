import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Editing Todos", () => {
  test("should delete todo when edited to empty", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Temporary task");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Temporary task$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await screen.locator(".todo-list li label").dblclick();
    await expect(screen.locator(".todo-list li .edit")).toBeVisible();
    await screen.locator(".todo-list li .edit").fill("");
    await screen.locator(".todo-list li .edit").press("Enter");
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Temporary task$/ })).not.toBeVisible();
    await expect(screen.locator(".todo-list li label")).not.toBeVisible();
  });
});
