import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Todo Creation", () => {
  test("Add todo with special characters", async ({ screen }) => {
    await expect(screen.locator(".new-todo")).toBeVisible();
    await screen.locator(".new-todo").fill("Buy @groceries & supplies (urgent!)");
    await screen.locator(".new-todo").press('Enter');
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Buy @groceries & supplies \(urgent!\)$/ })).toBeVisible();
    await expect(screen.locator(".todo-count")).toHaveText("1 item left");
  });
});
