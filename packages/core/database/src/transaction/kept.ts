// Builds the text of a statement once for each form, and keeps it without any value (RFC 58, "What a request may cost
// the database").
import type { Compilable } from "kysely";
import type { Engine } from "../connect/connect.ts";
import { formOf } from "./form.ts";
import { makeListsEven } from "./lists.ts";
import { checkedStatement, checkedTree, treeOf } from "./tied.ts";
import type { Keyed } from "./through-keys.ts";
import { type Slotted, slottedSql, toSql } from "./to-sql.ts";
import { asParameter } from "./values.ts";

/**
 * `compared` builds each statement anew as well, and fails if the kept one is another. It is the usual one, so that only
 * whoever runs an app for others says `kept`. `anew` keeps nothing.
 */
export type Keeping = "kept" | "compared" | "anew";
type Checked = ReturnType<typeof checkedStatement>;
/** Those whose text comes again. Any other has a text of its own for each length of a list, and it can be very long. */
const keptOnes = new WeakSet<object>();
export const isKept = (statement: object): boolean => keptOnes.has(statement);
export function asKept<Statement extends object>(statement: Statement): Statement {
  keptOnes.add(statement);
  return statement;
}
export type Check = (query: Compilable<unknown>, workspaceId: string) => Checked;

const mostForms = 1000;

/** One for each database that is opened, so two apps in one process share nothing. `onBuilt` is for tests. */
export function checkFor(
  engine: Engine,
  keeping: Keeping = "compared",
  onBuilt: () => void = () => {},
  keysOf: Keyed["keysOf"] = () => undefined,
): Check {
  const isCompared = keeping === "compared";
  const forms = new Map<string, Slotted>();
  const kept: Check = (query, workspaceId) => {
    const found = formOf(treeOf(query), engine, workspaceId, isCompared);
    const known = found && forms.get(found.key);
    if (found === undefined || known === undefined) {
      return first(query, workspaceId);
    }
    // The one that was not used for the longest time goes first.
    forms.delete(found.key);
    forms.set(found.key, known);
    return filled(known, found.values);
  };
  const readyTree = (query: Compilable<unknown>, workspaceId: string) => {
    const tree = checkedTree(query, engine, workspaceId);
    if (formOf(tree, engine, workspaceId) === undefined) {
      return { tree };
    }
    makeListsEven(tree);
    return { tree, form: formOf(tree, engine, workspaceId) };
  };
  /** From one copy, so that what was checked is what is kept, whatever the tree does when somebody reads it again. */
  const first: Check = (query, workspaceId) => {
    onBuilt();
    const { tree, form } = readyTree(query, workspaceId);
    if (form === undefined) {
      return toSql(tree, engine, { workspaceId, keysOf });
    }
    const text = slottedSql(tree, engine, form.places, { workspaceId, keysOf });
    if (forms.size >= mostForms) {
      forms.delete(forms.keys().next().value ?? "");
    }
    forms.set(form.key, text);
    return filled(text, form.values);
  };
  switch (keeping) {
    case "kept":
      return kept;
    case "anew":
      return (query, workspaceId) => checkedStatement(query, engine, workspaceId, keysOf);
    default:
      return (query, workspaceId) =>
        same(
          kept(query, workspaceId),
          toSql(readyTree(query, workspaceId).tree, engine, { workspaceId, keysOf }),
        );
  }
}

function filled({ sql, places }: Slotted, values: readonly unknown[]): Checked {
  return asKept({ sql, parameters: places.map((place) => asParameter(values[place])) });
}

function same(kept: Checked, anew: Checked): Checked {
  const isSame =
    kept.sql === anew.sql &&
    kept.parameters.length === anew.parameters.length &&
    kept.parameters.every((value, index) => Object.is(value, anew.parameters[index]));
  if (!isSame) {
    throw new TypeError("A kept statement is not the one that it stands for. It was not sent to the database.");
  }
  return kept;
}
