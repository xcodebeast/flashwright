import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test.beforeEach(async ({ screen }) => {
  await screen.navigate(process.env.APP_URL!);
});

test.describe("Editing Todos", () => {
  test("should-save-edit-on-blur", async ({ screen }) => {
    await screen.locator(".new-todo").fill("Call dentist");
    await screen.locator(".new-todo").press('Enter');
    await screen.locator(".todo-list li label").dblclick();
    await screen.locator(".todo-list li .edit").fill("Schedule dentist appointment");
    await screen.locator(".header h1").click();
    await expect(screen.locator(".todo-list li label").filter({ hasText: /^Schedule dentist appointment$/ })).toBeVisible();
  });
});
