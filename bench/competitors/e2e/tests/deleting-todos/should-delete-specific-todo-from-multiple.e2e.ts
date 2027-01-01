import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Deleting Todos", () => {
  test("should-delete-specific-todo-from-multiple", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Task 1");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Task 2");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Task 3");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 1$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 2$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 3$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("3 items left");
    await screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Task 2$/ }) }).hover();
    await screen.locator(".destroy", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Task 2$/ }) }) }).click();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 1$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 3$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("2 items left");
  });
});
