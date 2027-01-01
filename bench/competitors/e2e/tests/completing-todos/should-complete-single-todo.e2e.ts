import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Completing Todos", () => {
  test("should-complete-single-todo", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Buy groceries");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy groceries$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await screen.locator(".todo-list li .toggle").click();
    await expect(screen.locator(".todo-list li .toggle")).toBeChecked();
    await expect(screen.locator(".todo-count")).toHaveText("0 items left");
    await expect(screen.locator(".clear-completed")).toBeVisible();
  });
});
