// Which database an app uses, as `create` and `env create` are told.
import type { CliProblem } from "../answer.ts";
import type { Option } from "../options.ts";
import { type Engine, engines } from "./new-app/new-app.ts";

export const isEngine = (value: unknown): value is Engine => engines.some((engine) => engine === value);
export const engineOption: Option = { type: "string", needed: true, help: `Its database: ${engines.join(" or ")}` };
export const noEngine: CliProblem = {
  ...{ code: "cli.invalid_value", where: ["command line: --engine"] },
  message: '"--engine" names no database that an app can use.',
  fix: `write ${engines.map((one) => `"--engine=${one}"`).join(" or ")}.`,
};
