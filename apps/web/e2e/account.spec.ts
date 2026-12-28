/** Signing in and out, and the keys of programs. */
import { expect, signIn, signInByHand, stack, test } from "./support.ts";

test("signing out ends the session on the server", async ({ page, context }) => {
  await signInByHand(page);
  const [cookie] = (await context.cookies()).filter(({ name }) => name === "__Host-plimsoll");
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/sign-in$/);
  // Even the old cookie opens nothing.
  await context.addCookies([cookie!]);
  await page.goto("/");
  await expect(page).toHaveURL(/sign-in$/);
});

test("a wrong password is refused without saying what was wrong", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: stack().url });
  const page = await context.newPage();
  await page.goto("/shipments");
  await expect(page).toHaveURL(/sign-in$/);
  await page.getByLabel("Email").fill(stack().email);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("do not match an account")).toBeVisible();
  await context.close();
});

test("a key is shown once, opens the API, and stops when it is revoked", async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "Developers" }).click();
  await page.getByLabel("What is it for?").fill("Browser test");
  await page.getByRole("button", { name: "Create key" }).click();
  await expect(page.getByText("Choose at least one thing")).toBeVisible();

  await page.getByLabel("What is it for?").fill("Browser test");
  await page.getByLabel("Read shipments, totals and history").check();
  await page.getByRole("button", { name: "Create key" }).click();
  const token = (await page.locator("code", { hasText: /^plimsoll_.{43}$/ }).textContent())!;
  const row = page.getByRole("row", { name: /^Browser test/ });
  await expect(row).toContainText("Never");

  const ask = async (): Promise<number> => {
    const headers = { authorization: `Bearer ${token}` };
    return (await request.get(`${stack().api}/v1/emissions`, { headers })).status();
  };
  expect(await ask()).toBe(200);
  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  await expect(row).not.toContainText("Never");
  await page.getByRole("button", { name: "Revoke Browser test" }).click();
  await expect(row).toContainText("Revoked");
  expect(await ask()).toBe(401);
});

test("a webhook is set up, tried out, and shows why it did not arrive", async ({ page }) => {
  await signIn(page);
  await page.goto("/developers");
  await page.getByLabel("Address").fill("https://10.0.0.1/hook");
  await page.getByLabel("A file import finished").check();
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByText("must be on the public internet")).toBeVisible();

  // A name that can never exist, so nothing leaves this machine.
  const url = "https://plimsoll-test.invalid/hook";
  await page.getByLabel("Address").fill(url);
  await page.getByLabel("A file import finished").check();
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.locator("code", { hasText: /^whsec_/ })).toBeVisible();
  await page.getByRole("button", { name: `Send a test to ${url}` }).click();
  await expect(async () => {
    await page.reload();
    const row = page.getByRole("row", { name: /^Test event/ });
    await expect(row).toContainText("1: could not connect", { timeout: 500 });
    await expect(row).toContainText("Next attempt");
  }).toPass();
  await page.getByRole("button", { name: `Remove ${url}` }).click();
  await expect(page.getByText("There are no webhooks yet.")).toBeVisible();
});
