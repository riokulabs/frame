// What a plugin says in its manifest about the settings that it takes (RFC 10 rules 1 to 10).
import { isUsedByJavaScript, type LoadProblem, safeText } from "@unpublished/contracts";
import { checkValue, isReference, type ValueSetting } from "./check-value.ts";

export type Setting = { description?: string } & (
  | (ValueSetting & { default?: unknown; secret?: never; onlyInConfig?: true })
  | { type: "string"; secret: true; onlyInConfig?: never }
);

export interface Statement {
  properties: Readonly<Record<string, Setting>>;
  required: readonly string[];
}

export type StatementOutcome = { ok: true; statement: Statement } | { ok: false; problems: LoadProblem[] };

type Fields = Readonly<Record<string, unknown>>;
type Place = readonly (string | number)[];
/** Reports that `wrong` is what has to be said about this place. */
type Report = (place: Place, wrong: string) => void;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Rule 4. */
const isSettingName = (name: string) => /^[a-z][a-zA-Z0-9]{0,39}$/.test(name) && !isUsedByJavaScript(name);

const settingName =
  "a name of a setting starts with a small letter, goes on with letters and digits, has at most 40 characters, and is " +
  "none that every object in JavaScript has.";

const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;
const count = { fits: isCount, wrong: "this has to be a whole number of at least 0." };

interface Limits {
  smallest: string;
  largest: string;
  fits(value: unknown): boolean;
  wrong: string;
}

/** Rule 6: each type, with the two words that limit its values. */
const types = new Map<unknown, Limits | undefined>([
  ["string", { smallest: "minLength", largest: "maxLength", ...count }],
  ["number", { smallest: "minimum", largest: "maximum", fits: Number.isFinite, wrong: "this has to be a number." }],
  [
    "integer",
    {
      smallest: "minimum",
      largest: "maximum",
      fits: Number.isSafeInteger,
      wrong: "this has to be a whole number in the range that JavaScript holds exactly.",
    },
  ],
  ["boolean", undefined],
  ["array", { smallest: "minItems", largest: "maxItems", ...count }],
]);

const listOf = (words: readonly string[]) => words.map((word) => `"${word}"`).join(", ");

function checkWords(fields: Fields, allowed: readonly string[], at: Place, report: Report) {
  for (const word of Object.keys(fields)) {
    if (!allowed.includes(word)) {
      report([...at, word], `this word does not belong here. The words are ${listOf(allowed)}.`);
    }
  }
}

function checkEnum(options: unknown, at: Place, report: Report) {
  if (!Array.isArray(options) || options.length === 0) {
    report(at, "this has to be a list of at least one text.");
    return;
  }
  for (const [index, option] of options.entries()) {
    if (typeof option !== "string" || isReference(option)) {
      report([...at, index], 'this has to be a text that does not start with "env:" or "file:".');
    } else if (options.indexOf(option) < index) {
      report([...at, index], "this text stands in the list already.");
    }
  }
}

/** Rule 7. */
function checkLimits(setting: Fields, { smallest, largest, fits, wrong }: Limits, at: Place, report: Report) {
  const given = [smallest, largest].filter((word) => Object.hasOwn(setting, word));
  const unfit = given.filter((word) => !fits(setting[word]));
  for (const word of unfit) {
    report([...at, word], wrong);
  }
  if (given.length === 2 && unfit.length === 0 && (setting[smallest] as number) > (setting[largest] as number)) {
    report([...at, largest], `this may not be below "${smallest}".`);
  }
}

/** Rules 8 and 9. */
function checkDefault(setting: Fields, isRestRight: boolean, at: Place, report: Report) {
  if (isRestRight) {
    for (const { item, allowed } of checkValue(setting as unknown as ValueSetting, setting.default)) {
      report(item === undefined ? at : [...at, item], `this has to be ${allowed}.`);
    }
    return;
  }
  const isList = Array.isArray(setting.default);
  for (const [index, text] of (isList ? (setting.default as unknown[]) : [setting.default]).entries()) {
    if (isReference(text)) {
      report(isList ? [...at, index] : at, 'this may not start with "env:" or "file:".');
    }
  }
}

/** The words of rule 6 for this setting. An item of a list has no `default`, `secret` or `onlyInConfig`. */
function wordsOf(type: unknown, isSecret: boolean, isItem: boolean): string[] {
  const always = ["type", "description"];
  if (isSecret) {
    return [...always, "secret"];
  }
  const { smallest, largest } = types.get(type) ?? {};
  return [
    ...always,
    ...(isItem ? [] : ["default", "onlyInConfig"]),
    ...[smallest, largest].filter((word) => word !== undefined),
    ...(type === "string" ? ["enum"] : []),
    ...(type === "string" && !isItem ? ["secret"] : []),
    ...(type === "array" ? ["items"] : []),
  ];
}

/** Checks a setting, or with `isItem` what a list says about its entries. */
function checkSetting(setting: unknown, isItem: boolean, at: Place, reportTo: Report) {
  let isRight = true;
  const report: Report = (place, wrong) => {
    isRight = false;
    reportTo(place, wrong);
  };
  if (!isObject(setting)) {
    report(at, 'this has to be an object with a "type".');
    return;
  }
  const { type, secret } = setting;
  if (!types.has(type) || (isItem && type === "array")) {
    const allowed = isItem
      ? '"string", "number", "integer" or "boolean"'
      : '"string", "number", "integer", "boolean" or "array"';
    report([...at, "type"], `this has to be ${allowed}.`);
    return;
  }
  const isSecret = type === "string" && !isItem && Object.hasOwn(setting, "secret");
  if (isSecret && secret !== true) {
    report([...at, "secret"], "this has to be true. Take it out if the setting is no secret.");
    return;
  }
  const words = wordsOf(type, isSecret, isItem);
  checkWords(setting, words, at, report);
  if (Object.hasOwn(setting, "description") && typeof setting.description !== "string") {
    report([...at, "description"], "this has to be a text.");
  }
  if (isSecret) {
    return;
  }
  if (!isItem && Object.hasOwn(setting, "onlyInConfig") && setting.onlyInConfig !== true) {
    report([...at, "onlyInConfig"], "this has to be true. Take it out if the setting can come from every place.");
  }
  const limits = types.get(type);
  if (limits !== undefined) {
    checkLimits(setting, limits, at, report);
  }
  if (type === "string" && Object.hasOwn(setting, "enum")) {
    checkEnum(setting.enum, [...at, "enum"], report);
  }
  if (type === "array") {
    checkSetting(setting.items, true, [...at, "items"], report);
  }
  if (!isItem && Object.hasOwn(setting, "default")) {
    checkDefault(setting, isRight, [...at, "default"], report);
  }
}

/** Rule 5. Without usable `properties`, the names cannot be compared. */
function checkRequired(required: unknown, properties: Fields | undefined, at: Place, report: Report) {
  if (!Array.isArray(required)) {
    report(at, "this has to be a list of names.");
    return;
  }
  for (const [index, name] of required.entries()) {
    if (typeof name !== "string" || (properties !== undefined && !Object.hasOwn(properties, name))) {
      report([...at, index], 'this has to be the name of a setting under "properties".');
    } else if (required.indexOf(name) < index) {
      report([...at, index], "this name stands in the list already.");
    }
  }
}

function checkOuter(settings: unknown, report: Report) {
  if (!isObject(settings)) {
    report([], 'this has to be an object with "type" and "properties".');
    return;
  }
  const { type, properties, required = [], additionalProperties = false } = settings;
  checkWords(settings, ["type", "properties", "required", "additionalProperties"], [], report);
  if (type !== "object") {
    report(["type"], 'this has to be "object".');
  }
  if (additionalProperties !== false) {
    report(["additionalProperties"], "this has to be false.");
  }
  const named = isObject(properties) ? properties : undefined;
  if (named === undefined) {
    report(["properties"], "this has to be an object with the settings.");
  }
  for (const [name, setting] of Object.entries(named ?? {})) {
    if (isSettingName(name)) {
      checkSetting(setting, false, ["properties", name], report);
    } else {
      report(["properties", name], settingName);
    }
  }
  checkRequired(required, named, ["required"], report);
}

function shownStep(step: string | number): string {
  const shown = safeText(String(step));
  return `[${typeof step === "number" || shown !== step ? shown : `"${step}"`}]`;
}

/** `settings` is what the manifest of `plugin` has under this name, or undefined when it has nothing (rule 1). */
export function checkStatement(plugin: string, settings: unknown): StatementOutcome {
  const name = safeText(plugin);
  const wrongAt = new Map<string, string>();
  if (settings !== undefined) {
    checkOuter(settings, (place, wrong) => {
      wrongAt.set(`${name}: settings${place.map(shownStep).join("")}`, wrong);
    });
  }
  if (wrongAt.size === 0) {
    const { properties = {}, required = [] } = (settings ?? {}) as Partial<Statement>;
    return { ok: true, statement: { properties, required } };
  }
  const problems = [...wrongAt]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(
      ([place, wrong]): LoadProblem => ({
        code: "plugin.invalid_manifest",
        plugins: [plugin],
        message: `The settings in the manifest of ${name} are wrong here: ${wrong}`,
        where: [place],
        fix: `tell the author of ${name}.`,
      }),
    );
  return { ok: false, problems };
}
