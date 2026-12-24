// Every command that is there. One that is not built yet is an unknown one.
import type { Command } from "../options.ts";
import { check } from "./check.ts";
import { migrateFinish, migratePlan } from "./migrate.ts";
import { resolve } from "./resolve.ts";
import { start } from "./start.ts";

export const commands: readonly Command[] = [resolve, check, migratePlan, migrateFinish, start];
