import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test as base } from "@playwright/test";

export interface Stack {
  readonly url: string;
  /** The API itself, as a program would reach it. */
  readonly api: string;
  readonly email: string;
  readonly password: string;
  /** The value of a session cookie. */
  readonly session: string;
}
export const stack = (): Stack => JSON.parse(process.env["E2E_STACK"] ?? "{}") as Stack;

export async function signIn(page: Page): Promise<void> {
  const { session } = stack();
  // A cookie has no port. This prefix is accepted for a secure address only.
  const url = "https://localhost";
  await page.context().addCookies([
    {
      name: "__Host-plimsoll",
      value: session,
      url,
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto("/");
  await expect(page.getByText("Demo Forwarding (invented data)")).toBeVisible();
}

/** With the form, for tests that are about signing in or that end their session. */
export async function signInByHand(page: Page): Promise<void> {
  const { email, password } = stack();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Demo Forwarding (invented data)")).toBeVisible();
}

/**
 * A page that fails the test when the browser reports a problem: a script or style that the
 * security policy blocked, or a page whose server and browser versions differ.
 */
export const test = base.extend<{ problems: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires this form.
  baseURL: async ({}, use) => use(stack().url),
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(error.message));
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(" | ")}`),
  ).toEqual([]);
}
export { expect };
