import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Deleting Todos", () => {
  test("should-delete-single-todo", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Task to delete");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task to delete$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await screen.locator(".todo-list li").hover();
    await expect(screen.locator(".destroy", { within: screen.locator(".todo-list li") })).toBeVisible();
    await screen.locator(".destroy", { within: screen.locator(".todo-list li") }).click();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Task to delete$/ })).not.toBeVisible();
    await expect(screen.locator(".todo-list li label")).not.toBeVisible();
  });
});
