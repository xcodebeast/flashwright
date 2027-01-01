import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Adding Todos", () => {
  test("should trim whitespace from new todo", async ({ screen }) => {
    await screen.locator(".new-todo").fill("   Todo with spaces   ");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Todo with spaces$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
  });
});
