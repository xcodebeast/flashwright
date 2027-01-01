import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Completing Todos", () => {
  test("should-uncomplete-completed-todo", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Buy groceries");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".todo-list li .toggle").click();
    await screen.locator(".todo-list li .toggle").click();
  });
});
