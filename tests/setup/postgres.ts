import type { TestProject } from "vitest/node";
import { startPostgres } from "../helpers/postgres.mjs";

declare module "vitest" {
  export interface ProvidedContext {
    /** Postgres 18 for the game-server tests; "" when Docker isn't available. */
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const pg = await startPostgres();
  project.provide("databaseUrl", pg?.url ?? "");
  return async () => {
    await pg?.stop();
  };
}
