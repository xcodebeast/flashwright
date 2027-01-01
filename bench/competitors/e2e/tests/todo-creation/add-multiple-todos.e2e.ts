import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Todo Creation", () => {
  test("Add multiple todos", async ({ screen }) => {
    await expect(screen.locator(".new-todo")).toBeVisible();
    await screen.locator(".new-todo").fill("Buy groceries");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy groceries$/ })).toBeVisible();
    await screen.locator(".new-todo").fill("Walk the dog");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Walk the dog$/ })).toBeVisible();
    await screen.locator(".new-todo").fill("Read a book");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Read a book$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy groceries$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Walk the dog$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Read a book$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("3 items left");
    await expect(screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Buy groceries$/ }) }) })).not.toBeChecked();
  });
});
