import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Todo Creation", () => {
  test("Add a single todo", async ({ screen }) => {
    await expect(screen.locator(".new-todo")).toBeVisible();
    await screen.locator(".new-todo").fill("Buy groceries");
    await expect(screen.locator(".new-todo")).toHaveValue("Buy groceries");
    await screen.locator(".new-todo").press("Enter");
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy groceries$/ })).toBeVisible();
    await expect(screen.locator(".new-todo")).toHaveValue("");
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
    await expect(screen.locator(".todo-list li .toggle")).not.toBeChecked();
  });
});
