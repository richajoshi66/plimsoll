/** What holds for every page: accessible in both colour schemes, no sideways scrolling, a strict policy. */
import { expect, expectAccessible, signIn, test } from "./support.ts";

const PAGES = [
  "/",
  "/?seq=3&by=month",
  "/shipments?customer=C-101",
  "/changes?from=3&to=7",
  "/factors",
  "/design",
];

for (const colorScheme of ["light", "dark"] as const) {
  test(`axe finds nothing, ${colorScheme}`, async ({ page, problems }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/sign-in");
    await expectAccessible(page);
    await signIn(page);
    for (const path of PAGES) {
      await page.goto(path);
      await expectAccessible(page);
    }
    // One shipment with a number, and the same one before there was a factor for it.
    await page.goto("/shipments?from=2026-02-01&to=2026-03-01&seq=3");
    await page.locator("tbody a").first().click();
    await expect(page.getByText("This leg has no number.").first()).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "go to the latest" }).click();
    await expect(page.getByText("Total for this leg").first()).toBeVisible();
    await expectAccessible(page);

    expect(problems).toEqual([]);
    await page.goto("/nothing-here");
    await expectAccessible(page);
    problems.length = 0; // the browser reports the 404 itself
  });
}

test("a phone scrolls the tables, not the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  for (const path of [...PAGES, "/sign-in"]) {
    await page.goto(path);
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, path).toBe(0);
  }
});

test("only the server's own scripts may run", async ({ page }) => {
  const policies = [];
  for (let i = 0; i < 2; i += 1) {
    const response = await page.goto("/sign-in");
    policies.push(response?.headers()["content-security-policy"] ?? "");
  }
  expect(policies[0]).toContain("'strict-dynamic'");
  expect(policies[0]).not.toContain("unsafe");
  expect(policies[0]).toContain("frame-ancestors 'none'");
  // A nonce that is used twice protects nothing.
  expect(policies[0]).not.toBe(policies[1]);
});
