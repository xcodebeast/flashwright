import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Todo Creation", () => {
  test("Prevent adding empty todo", async ({ screen }) => {
    await expect(screen.locator(".new-todo")).toBeVisible();
    await screen.locator(".new-todo").click();
    await screen.locator(".new-todo").press("Enter");
    await expect(screen.locator(".todo-list li")).toHaveCount(0);
    await expect(screen.locator(".new-todo")).toHaveValue("");
  });
});
