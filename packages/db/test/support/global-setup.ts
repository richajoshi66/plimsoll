/**
 * One fresh database per test run. Set PLIMSOLL_TEST_ADMIN_URL to use another server; it must
 * name a superuser on a server that is safe to write to. Otherwise the project's own cluster.
 */
import type { TestProject } from "vitest/node";

import { startCluster } from "../../scripts/dev-db.ts";
import { createDatabase, createPool, createRoles, migrate } from "../../src/index.ts";

declare module "vitest" {
  interface ProvidedContext {
    adminUrl: string;
    ownerUrl: string;
    appUrl: string;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const adminUrl = process.env["PLIMSOLL_TEST_ADMIN_URL"] ?? (await startCluster());
  const name = `plimsoll_test_${process.pid}_${Date.now()}`;
  const urlFor = (role: string, database: string): string => {
    const url = new URL(adminUrl);
    url.username = role;
    url.password = "";
    url.pathname = `/${database}`;
    return url.href;
  };

  const admin = createPool(adminUrl, 1);
  await createRoles(admin);
  await createDatabase(admin, name);
  const owner = createPool(urlFor("plimsoll_owner", name), 1);
  await migrate(owner);
  await owner.end();

  const inside = new URL(adminUrl);
  inside.pathname = `/${name}`;
  project.provide("adminUrl", inside.href);
  project.provide("ownerUrl", urlFor("plimsoll_owner", name));
  project.provide("appUrl", urlFor("plimsoll_app", name));
  return async () => {
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  };
}
