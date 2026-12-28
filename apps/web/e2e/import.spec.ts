/** A file sent through the page. The other tests read the demonstration ledger, so it adds nothing. */
import { expect, expectAccessible, signIn, test } from "./support.ts";

const HEADER =
  "shipment_ref,customer_ref,customer_name,origin,destination,leg_ref,mode,category,mass," +
  "mass_unit,mass_quality,distance,distance_unit,distance_basis,distance_quality,activity_date";
const faulty = (n: number): string =>
  `NEW-${n},C-9,Nobody,Here,There,1,road,hgv,heavy,tonne,primary,10,km,sfd,primary,2026-05-01`;

test("a file with mistakes says which rows to correct", async ({ page, problems }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Imports" }).click();
  await expect(page.getByRole("link", { name: "2026-q1.csv" })).toBeVisible();
  const send = async (name: string, text: string): Promise<void> => {
    const file = { name, mimeType: "text/csv", buffer: Buffer.from(text) };
    await page.getByLabel("CSV file").setInputFiles(file);
    await page.getByRole("button", { name: "Import" }).click();
  };
  await send("not-shipments.csv", "a,b\n1,2\n");
  await expect(page.getByText("The file was not imported: the header lacks")).toBeVisible();

  // The browser reports the refusal itself; nothing else may be wrong.
  expect(problems.every((problem) => problem.includes("400"))).toBe(true);
  problems.length = 0;

  await send("mistakes.csv", [HEADER, faulty(1), faulty(2)].join("\n"));
  await expect(page.getByRole("heading", { level: 1, name: "mistakes.csv" })).toBeVisible();
  // The page follows the import by itself.
  await expect(page.getByRole("status")).toHaveText("Finished", { timeout: 15_000 });
  await expect(page.getByRole("row", { name: /^3 mass / })).toBeVisible();
  await expectAccessible(page);
});

test("a file larger than what Next.js keeps in memory arrives whole", async ({ page }) => {
  await signIn(page);
  await page.goto("/imports");
  const rows = Array.from({ length: 1000 }, (_, n) => `${faulty(n % 10)},${"x".repeat(12_000)}`);
  const text = [`${HEADER},notes`, ...rows].join("\n");
  expect(text.length).toBeGreaterThan(12_000_000);
  await page
    .getByLabel("CSV file")
    .setInputFiles({ name: "large.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Import" }).click();
  await expect(page.getByRole("status")).toHaveText("Finished", { timeout: 20_000 });
  await expect(page.getByText("These columns were not used: notes.")).toBeVisible();
  await expect(page.locator(".figure", { hasText: "Rows" }).locator("dd")).toHaveText("1,000");
});
