// Every command that is there. One that is not built yet is an unknown one.
import type { Command } from "../options.ts";
import { check } from "./check.ts";
import { create } from "./create.ts";
import { dev } from "./dev.ts";
import { envCreate } from "./env.ts";
import { jobs, jobsRetry } from "./jobs.ts";
import { keyNew } from "./key.ts";
import { memberAdd } from "./member.ts";
import { migrateExpand, migrateFinish, migratePlan } from "./migrate.ts";
import { migrateContract } from "./migrate-contract.ts";
import { resolve } from "./resolve.ts";
import { routes } from "./routes.ts";
import { start } from "./start.ts";
import { state } from "./state.ts";
import { types } from "./type-names.ts";
import { workspaceCreate } from "./workspace.ts";

export const commands: readonly Command[] = [
  ...[resolve, check, routes, types, migratePlan, migrateFinish, migrateExpand, migrateContract],
  ...[keyNew, memberAdd, workspaceCreate, jobs, jobsRetry, create, envCreate, dev, start, state],
];
