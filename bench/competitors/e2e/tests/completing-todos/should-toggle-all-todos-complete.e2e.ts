import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Completing Todos", () => {
  test("should-toggle-all-todos-complete", async ({ screen }) => {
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
    await screen.locator("label[for=\"toggle-all\"]").click();
    await expect(screen.locator(".todo-count")).toHaveText("0 items left");
    await expect(screen.locator(".clear-completed")).toBeVisible();
  });
});
