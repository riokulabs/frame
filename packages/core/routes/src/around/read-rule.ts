// Reads the definition of one rule around routes. It runs no code of the app.
import { definitionPlace, type Form, isPlain, Report, readObject, toProblems } from "@unpublished/actions";
import {
  type AroundCode,
  type AroundDefinition,
  type AroundInput,
  type RegistryEntry,
  safeText,
} from "@unpublished/contracts";
import type { RequestLimit } from "../limits/limits.ts";
import { limitIn, limitText, roleNames } from "../read-route.ts";
import { type RuleAddress, readRuleAddress } from "./rule-address.ts";

/** A rule whose definition has no mistake. */
export interface KnownRule {
  readonly name: string;
  readonly file: string;
  readonly address: RuleAddress;
  /** Tells its count from those of others. */
  readonly id: string;
  /** Only members with one of these get past it. First these, then the limit, then the code. */
  readonly roles?: readonly string[];
  readonly limit?: RequestLimit;
  readonly by?: "company" | ((input: AroundInput) => unknown);
  readonly code?: AroundCode;
}

const optionForms = {
  roles: roleNames,
  limit: limitText,
  by: {
    expected: '"company", or a function that gives a text',
    fits: (value) => value === "company" || typeof value === "function",
  },
} satisfies Record<string, Form>;

type Place = ReturnType<typeof definitionPlace>;
const mistakeIn = "around.invalid";
const example = 'around("/internal/*", { roles: ["core.owner"] }) or around("*", async (input, next) => { ... })';

interface ReadParts {
  readonly good: ReadonlyMap<string, unknown>;
  readonly code: AroundCode | undefined;
}

/** What stands behind the address: options, code, or both. */
function readParts(report: Report, place: Place, definition: AroundDefinition): ReadParts {
  const written: readonly unknown[] = Array.isArray(definition.written) ? definition.written : [];
  const last = written.at(-1);
  const code = typeof last === "function" ? (last as AroundCode) : undefined;
  const [options = {}, ...others] = code === undefined ? written : written.slice(0, -1);
  if (others.length > 0 || !isPlain(options)) {
    report.refuse(place, "has a wrong form", `write ${example}`);
    return { good: new Map(), code };
  }
  const good = readObject(report, place, options as object, optionForms);
  if (report.found.length > 0) {
    return { good, code };
  }
  if (good.has("by") && !good.has("limit")) {
    report.refuse(place, 'has "by" without "limit"', 'write a limit beside it, such as limit: "10 per hour"');
  } else if (good.size === 0 && code === undefined) {
    report.refuse(place, "does nothing", `write ${example}`);
  }
  return { good, code };
}

export function readRouteRule({ name, file, owner, definition }: RegistryEntry<AroundDefinition>) {
  const report = new Report([], "The rule");
  const place = definitionPlace({ owner, places: [file] }, 0, name);
  const { good, code } = readParts(report, place, definition);
  const result = readRuleAddress(name);
  if ("mistake" in result) {
    report.refuse(place, result.mistake, result.fix);
  } else if (report.found.length === 0) {
    const [roles, by] = [good.get("roles") as readonly string[] | undefined, good.get("by") as KnownRule["by"]];
    const rule: KnownRule = {
      name,
      file,
      address: result.address,
      id: `rule ${definition.order}`,
      ...limitIn(good.get("limit")),
      ...(by !== undefined && { by }),
      ...(roles && { roles: [...roles] }),
      ...(code && { code }),
    };
    return { rule };
  }
  const problems = toProblems(report.found).map(({ message, fix }) => ({
    code: mistakeIn,
    message,
    where: [safeText(file)],
    fix,
  }));
  return { problems };
}
