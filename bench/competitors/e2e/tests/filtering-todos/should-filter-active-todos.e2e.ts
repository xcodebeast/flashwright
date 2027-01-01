import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Filtering Todos", () => {
  test("should-filter-active-todos", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Active 1");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Active 2");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Will complete");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Active 1$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Active 2$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Will complete$/ })).toBeVisible();
    await screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Will complete$/ }) }) }).click();
    await expect(screen.locator(".toggle", { within: screen.locator(".todo-list li").filter({ has: screen.locator("label").filter({ hasText: /^Will complete$/ }) }) })).toBeChecked();
    await expect(screen.locator(".todo-count")).toHaveText("2 items left");
    await screen.locator(".filters a[href=\"#/active\"]").click();
    await expect(screen).toHaveURL(/\#\/active$/);
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Active 1$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Active 2$/ })).toBeVisible();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Will complete$/ })).not.toBeVisible();
    await expect(screen.locator(".filters a[href=\"#/active\"]")).toBeVisible();
  });
});
