import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Completing Todos", () => {
  test("should complete multiple todos", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Buy milk");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Walk dog");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Finish report");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy milk$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Walk dog$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Finish report$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("3 items left");
    await screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Buy milk$/ }) }) }).click();
    await expect(screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Buy milk$/ }) }) })).toBeChecked();
    await expect(screen.locator(".todo-count")).toHaveText("2 items left");
    await screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Finish report$/ }) }) }).click();
    await expect(screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Finish report$/ }) }) })).toBeChecked();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await expect(screen.locator(".clear-completed")).toBeVisible();
  });
});
