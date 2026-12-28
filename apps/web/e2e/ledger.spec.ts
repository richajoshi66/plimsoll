import { expect, signIn, stack, test } from "./support.ts";

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

const total = "Emissions of all shipments, fuel production included";

test("a total leads down to the published factor behind it", async ({ page }) => {
  await page.getByRole("link", { name: "Lane" }).click();
  await page.getByRole("link", { name: "Shanghai → Manchester" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Shipments: Shanghai → Manchester",
  );
  await page.locator("tbody a").first().click();

  const leg = page.getByRole("region", { name: "Leg 1", exact: true });
  await expect(leg.getByRole("heading", { name: /Leg 1: Sea/ })).toBeVisible();
  await expect(leg.getByText("Factors by Category, ID").first()).toBeVisible();
  await expect(
    leg.getByRole("link", { name: /Greenhouse gas reporting: conversion factors/ }).first(),
  ).toHaveAttribute("href", /^https:\/\/assets\.publishing\.service\.gov\.uk\//);

  // The calculation as it is written out must be right, to the last digit.
  const numbers = await leg
    .locator(".stage", { has: page.getByRole("heading", { name: "Fuel burnt" }) })
    .locator(".working .figure dd")
    .allTextContents();
  const digits = numbers.map((text) => /[\d.,]+/.exec(text)?.[0].replaceAll(",", "") ?? "");
  expect(digits).toHaveLength(4);
  const scaled = digits.map((text) => {
    const [whole = "", fraction = ""] = text.split(".");
    return { n: BigInt(whole + fraction), places: fraction.length };
  });
  const [activity, adjustment, factor, result] = scaled;
  const places = activity!.places + adjustment!.places + factor!.places;
  const exact = activity!.n * adjustment!.n * factor!.n;
  const off = exact - result!.n * 10n ** BigInt(places - result!.places);
  // Rounded once, at the end: at most half of the last digit shown.
  expect((off < 0n ? -off : off) * 2n).toBeLessThanOrEqual(10n ** BigInt(places - 6));
});

test("the shipments of a group add up to the group", async ({ page }) => {
  await page.goto("/shipments?mode=air&from=2025-08-01&to=2025-09-01");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Shipments: Air, Aug 2025");
  const rows = await page.locator("tbody tr td:nth-child(6)").allTextContents();
  const legs = await page.getByRole("region", { name: "Total" }).locator("dd").last().textContent();
  expect(rows.length).toBeGreaterThan(1);
  expect(legs?.trim()).toBe(String(rows.length));
});

test("moving the load line shows what was reported then", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Read the ledger as it stood after" });
  await expect(slider).toHaveAttribute("aria-valuetext", /2 Dec 2026.*t CO₂e/);
  await slider.focus();
  // Four steps back, faster than the page follows.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/seq=3$/);
  await expect(page.getByText("There is no total, because 120 of 360 legs have")).toBeVisible();
  await expect(
    page.getByText("You are reading the ledger as it stood on 9 Apr 2026"),
  ).toBeVisible();

  // The moment stays with the visitor on the way down.
  await page.getByRole("link", { name: "Month" }).click();
  await page.getByRole("link", { name: "Feb 2026" }).click();
  // The heading and not the address, which has seq=3 on the page before as well.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Shipments: Feb 2026");
  await expect(page).toHaveURL(/seq=3/);
  await page.locator("tbody a").first().click();
  await expect(page.getByText("This leg has no number.").first()).toBeVisible();
  await page.getByRole("link", { name: "go to the latest" }).click();
  await expect(page.getByText("This leg has no number.")).toHaveCount(0);
  await expect(page.getByText("conversion factors 2026").first()).toBeVisible();
});

test("the control and the drawing agree with a mouse as well", async ({ page }) => {
  const slider = page.getByRole("slider");
  const box = (await slider.boundingBox())!;
  await page.mouse.click(box.x + 14, box.y + box.height / 2);
  await expect(page).toHaveURL(/seq=1$/);
  await expect(page.getByText("as it stood on 6 Oct 2025")).toBeVisible();
});

test("a date is looked up in the ledger", async ({ page }) => {
  await page.getByLabel("Or on a date").fill("2026-10-31");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page).toHaveURL(/seq=5$/);
  await page.goto("/?on=2020-01-01");
  await expect(page.getByText("Nothing had been published at that moment.")).toBeVisible();
  await page.goto("/?on=nonsense");
  await expect(page.getByText("not a date the ledger can look up")).toBeVisible();
});

test("a difference is explained, and each side can be opened", async ({ page }) => {
  await page.goto("/?seq=5");
  await page.getByRole("link", { name: "See what changed since" }).click();
  await expect(page.getByRole("heading", { name: "What changed, and why" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Shipment data corrected 2/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Leg removed 1/ })).toBeVisible();
  const row = page.getByRole("row", { name: /leg 1 Shipment data corrected/ });
  const [before, after] = await row.getByRole("link").allTextContents();
  // The typing error: ten times the weight.
  expect(Number(before?.replace(",", ""))).toBeCloseTo(Number(after?.replace(",", "")) * 10, -1);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/seq=5$/);

  await page.goto("/changes?from=3&to=4");
  await expect(page.getByRole("row", { name: /^Emission factor changed 120/ })).toBeVisible();
});

test("an address of something else shows nothing", async ({ page, problems }) => {
  for (const path of [
    `/shipments/${crypto.randomUUID()}`,
    "/shipments/not-an-id",
    "/?seq=999",
    "/?seq=latest",
  ]) {
    await page.goto(path);
    await expect(page.getByText("There is nothing at this address")).toBeVisible();
  }
  await page.goto("/shipments?mode=teleport");
  await expect(page.getByText("something the ledger cannot look up")).toBeVisible();
  // The browser itself reports a page that answers 404; nothing else may be wrong.
  expect(problems.every((problem) => problem.includes("404"))).toBe(true);
  problems.length = 0;
});

test("signing out ends the session on the server", async ({ page, context }) => {
  const [cookie] = (await context.cookies()).filter(({ name }) => name === "__Host-plimsoll");
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  await expect(page.getByText(total)).toBeVisible();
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
