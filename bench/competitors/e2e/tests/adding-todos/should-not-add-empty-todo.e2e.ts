import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Adding Todos", () => {
  test("should not add empty todo", async ({ screen }) => {
    await screen.locator(".new-todo").click();
    await expect(screen.locator(".new-todo")).toBeFocused();
    await screen.locator(".new-todo").press("Enter");
    await expect(screen.locator(".todo-list")).not.toBeVisible();
  });
});
