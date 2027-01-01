import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Adding Todos", () => {
  test("should add multiple todos", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Buy milk");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy milk$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await screen.locator(".new-todo").fill("Walk the dog");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy milk$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Walk the dog$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("2 items left");
    await screen.locator(".new-todo").fill("Finish report");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy milk$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Walk the dog$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Finish report$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("3 items left");
  });
});
