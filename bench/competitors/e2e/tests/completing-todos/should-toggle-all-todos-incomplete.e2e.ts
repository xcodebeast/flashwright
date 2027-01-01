import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Completing Todos", () => {
  test("should toggle all todos incomplete", async ({ screen }) => {
    await screen.locator(".new-todo").fill("First todo");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Second todo");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".new-todo").fill("Third todo");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator("label[for=\"toggle-all\"]").click();
    await expect(screen.locator(".todo-count")).toHaveText("0 items left");
    await screen.locator("label[for=\"toggle-all\"]").click();
    await expect(screen.locator(".todo-count")).toHaveText("3 items left");
  });
});
