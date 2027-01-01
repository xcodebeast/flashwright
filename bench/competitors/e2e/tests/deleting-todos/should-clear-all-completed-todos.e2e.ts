import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Deleting Todos", () => {
  test("should-clear-all-completed-todos", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Task 1");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Task 2");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Task 3");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label")).toHaveText(["Task 1","Task 2","Task 3"]);
    await screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Task 1$/ }) }) }).click();
    await screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Task 3$/ }) }) }).click();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await expect(screen.locator(".clear-completed")).toBeVisible();
    await screen.locator(".clear-completed").click();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task 2$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
  });
});
