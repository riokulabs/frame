// Reads the definition of one rule around routes. It runs no code of the app.
import { definitionPlace, isPlain, Report, readObject, toProblems } from "@unpublished/actions";
import { type AroundCode, type AroundDefinition, type RegistryEntry, safeText } from "@unpublished/contracts";
import { roleNames } from "../read-route.ts";
import { type RuleAddress, readRuleAddress } from "./rule-address.ts";

/** A rule whose definition has no mistake. */
export interface KnownRule {
  readonly name: string;
  readonly file: string;
  readonly address: RuleAddress;
  /** Only members with one of these get past it. They come before its code. */
  readonly roles?: readonly string[];
  readonly code?: AroundCode;
}

const mistakeIn = "around.invalid";
const example = 'around("/internal/*", { roles: ["owner"] }) or around("*", async (input, next) => { ... })';

export function readRouteRule({ name, file, owner, definition }: RegistryEntry<AroundDefinition>) {
  const report = new Report([], "The rule");
  const place = definitionPlace({ owner, places: [file] }, 0, name);
  const written: readonly unknown[] = Array.isArray(definition.written) ? definition.written : [];
  const code = typeof written.at(-1) === "function" ? (written.at(-1) as AroundCode) : undefined;
  const others = code === undefined ? written : written.slice(0, -1);
  const [options = {}] = others;
  const result = readRuleAddress(name);
  if ("mistake" in result) {
    report.refuse(place, result.mistake, result.fix);
  }
  if (others.length > 1 || !isPlain(options)) {
    report.refuse(place, "has a wrong form", `write ${example}`);
  } else {
    const roles = readObject(report, place, options as object, { roles: roleNames }).get("roles");
    if (report.found.length === 0 && roles === undefined && code === undefined) {
      report.refuse(place, "does nothing", `write ${example}`);
    }
    if (report.found.length === 0 && "address" in result) {
      const rule: KnownRule = {
        name,
        file,
        address: result.address,
        ...(roles !== undefined && { roles: [...(roles as readonly string[])] }),
        ...(code && { code }),
      };
      return { rule };
    }
  }
  const problems = toProblems(report.found).map(({ message, fix }) => ({
    code: mistakeIn,
    message,
    where: [safeText(file)],
    fix,
  }));
  return { problems };
}
