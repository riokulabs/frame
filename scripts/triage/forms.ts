// What the forms in .github/ISSUE_TEMPLATE/ ask for, and which labels an answer gives. A test compares this with them.
import { beforeHeading, isEmpty, numbersIn, partsOf, withoutComments } from "./parts.ts";

interface Form {
  readonly needed: readonly string[];
  readonly optional: readonly string[];
}
const boxes = "Before you send it";
const ofVersion = ["Kind of version", "Version", "Node.js", "Database", "System"];

/** By the label that the form gives. */
export const forms: Readonly<Record<string, Form>> = {
  bug: {
    needed: [
      ...["What happens", "What should happen", "The shortest way to see it", "Which part", "Did it work before"],
      ...[...ofVersion, "Where the app runs", boxes],
    ],
    optional: ["Last version where it worked", "Log"],
  },
  docs: {
    needed: ["Which page", "What is wrong or missing", boxes],
    optional: ["What a reader should know afterwards"],
  },
  feature: {
    needed: ["The problem", "The code you would like to write", "Which part", "Would you build it", boxes],
    optional: ["What you write today", "Other ways you thought about", "How others do it"],
  },
  performance: {
    needed: [
      ...["What you measured", "How you measured it", "The numbers", "Beside what", "Which part"],
      ...[...ofVersion, boxes],
    ],
    optional: ["Profile or query plan"],
  },
  chore: {
    needed: ["Kind", "Result", "How it is proven", "Which part"],
    optional: ["Not included", "Waits for"],
  },
};

const headings = new Set(Object.values(forms).flatMap(({ needed, optional }) => [...needed, ...optional]));

export const areas: Readonly<Record<string, string>> = {
  "Command line": "area:cli",
  "Database and migrations": "area:database",
  "Routes and HTTP": "area:http",
  "Who may see and do what": "area:access",
  "Jobs and events": "area:jobs",
  "Writing an app or a plugin": "area:sdk",
  "Testing an app": "area:testing",
  "A plugin that comes with the framework": "area:plugins",
  Documentation: "area:docs",
  "Checks and CI": "area:ci",
  "Something else": "area:core",
};
/** A task says itself of which kind it is. */
export const kinds: readonly string[] = ["feature", "bug", "performance", "docs", "chore"];

const ownValue = (from: Readonly<Record<string, string>>, name: string | undefined) =>
  name !== undefined && Object.hasOwn(from, name) ? from[name] : undefined;

/** The form that shares the most headings with the text. An issue that came through the API can have none. */
function formOf(parts: ReadonlyMap<string, string>): string | undefined {
  const shared = Object.entries(forms).map(([label, { needed, optional }]) => ({
    label,
    count: [...needed, ...optional].filter((heading) => heading !== boxes && parts.has(heading)).length,
  }));
  const [best] = shared.toSorted((a, b) => b.count - a.count);
  return best !== undefined && best.count > 0 ? best.label : undefined;
}

/**
 * The needed headings without an answer, or "no form" if it is not to be seen which one was meant. The boxes at the end are for
 * strangers: whoever may write to this repository knows what they say.
 */
export function missingIn(body: string | null, isOfTeam = false): readonly string[] | "no form" {
  const parts = partsOf(body, headings);
  const form = formOf(parts);
  if (form === undefined) {
    return "no form";
  }
  const isMissing = (heading: string) => {
    const part = parts.get(heading);
    if (heading === boxes) {
      return !isOfTeam && (!/- \[x\]/iu.test(part ?? "") || /- \[ \]/u.test(part ?? ""));
    }
    return isEmpty(part);
  };
  return forms[form]?.needed.filter(isMissing) ?? [];
}

/** The kind, the area and `regression`, as far as the text says them. */
export function labelsFrom(body: string | null): string[] {
  const parts = partsOf(body, headings);
  const form = formOf(parts);
  if (form === undefined) {
    return [];
  }
  const kind = parts.get("Kind")?.toLowerCase() ?? "";
  const area = form === "docs" ? "area:docs" : ownValue(areas, parts.get("Which part"));
  return [
    form === "chore" && kinds.includes(kind) ? kind : form,
    ...(area === undefined ? [] : [area]),
    ...(form === "bug" && parts.get("Did it work before") === "Yes, in an earlier version" ? ["regression"] : []),
  ];
}

/** The issues that have to be closed first: below the heading, or on a line of its own in an older issue. */
export function waitsFor(body: string | null): number[] {
  const below = beforeHeading(partsOf(body, headings).get("Waits for") ?? "");
  const lines = withoutComments(body ?? "").matchAll(/^[^\w\r\n]{0,10}Waits for:(.*)$/gmu);
  return numbersIn([below, ...[...lines].map(([, rest = ""]) => rest)].join("\n"));
}
