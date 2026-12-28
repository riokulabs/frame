// The form of a statement: all of its tree without the values (RFC 58, "What a request may cost the database"). Two
// statements with one form have the same text, and the check of their ties to the workspace gives the same for both.
import { type AliasedExpression, expressionBuilder } from "kysely";
import type { Engine } from "../connect/connect.ts";
import { wordsOfNodes } from "./allowed.ts";
import { evenList } from "./lists.ts";
import { storedFor } from "./values.ts";

/** Where a value stands in a copy of a tree: the node with it, or with a list of them. The number is that of the first. */
export type Places = Map<unknown, number>;

export interface Form {
  /** Says every kind, name, operator, length and constant, and which values are the workspace of the call. */
  readonly key: string;
  /** In the order in which the key has them. */
  readonly values: readonly unknown[];
  readonly places: Places;
}

/** A longer form, or one with more values, is rare, and would take the memory of many others. */
const longestKey = 10_000;
const mostValues = 2000;

/**
 * One character for each word that a tree repeats, which makes a key four times shorter. None of them is a digit, with which
 * every other text begins, or a sign of the reader.
 */
const signs = new Map(wordsOfNodes.map((word, index) => [word, String.fromCharCode(0x80 + index)]));
const written = (text: string) => signs.get(text) ?? `${text.length}"${text}`;

/**
 * The piece of the key for the nodes of `columnAs`, and for no other one. It is found by the node itself, so a copy or a node that
 * looks the same has none.
 */
const pieces = new WeakMap<object, string>();

/**
 * Nothing for a statement that is better not kept. It reads each part once, as `plain` does. `isCompared`: it also reads what it
 * knows, and fails if that is something else.
 */
export function formOf(tree: unknown, engine: Engine, workspaceId: string, isCompared = false): Form | undefined {
  const reader = new FormReader(engine, workspaceId, isCompared);
  reader.read(tree);
  const { key, values, places } = reader;
  return reader.canBeKept && key.length <= longestKey && values.length <= mostValues
    ? { key, values, places }
    : undefined;
}

class FormReader {
  key = "";
  canBeKept = true;
  readonly values: unknown[] = [];
  readonly places: Places = new Map();
  readonly #engine: Engine;
  readonly #workspaceId: string;
  readonly #isCompared: boolean;

  constructor(engine: Engine, workspaceId: string, isCompared: boolean) {
    this.#engine = engine;
    this.#workspaceId = workspaceId;
    this.#isCompared = isCompared;
  }

  /** Each text says its length, so no name can look like the end of itself and the beginning of something else. */
  read(content: unknown): void {
    if (typeof content === "string") {
      this.key += written(content);
    } else if (Array.isArray(content)) {
      this.key += `[${content.length}:`;
      for (let index = 0; index < content.length; index += 1) {
        this.read(content[index]);
      }
    } else if (typeof content === "object" && content !== null) {
      this.#readNode(content as Readonly<Record<string, unknown>>);
    } else {
      this.key += `${typeof content} ${String(content)};`;
      // Anything else is refused, or is a constant that nobody has thought of.
      this.canBeKept &&= content === undefined || content === null || typeof content === "boolean";
    }
  }

  #readNode(node: Readonly<Record<string, unknown>>): void {
    const known = pieces.get(node);
    if (known === undefined) {
      this.#readParts(node);
      return;
    }
    if (this.#isCompared) {
      const before = this.key.length;
      this.#readParts(node);
      if (this.key.slice(before) !== known) {
        throw new TypeError(
          "What is known of a column is not what stands in it. The statement was not sent to the database.",
        );
      }
    } else {
      this.key += known;
    }
  }

  #readParts(node: Readonly<Record<string, unknown>>): void {
    const { kind } = node;
    this.key += "{";
    // Also what a node inherits, because Kysely reads that too.
    for (const name in node) {
      this.key += written(name);
      const content = name === "kind" ? kind : node[name];
      if (kind === "ValueNode" && name === "value" && !node["immediate"]) {
        this.places.set(node, this.values.length);
        this.#readValue(content);
      } else if (kind === "PrimitiveValueListNode" && name === "values" && Array.isArray(content)) {
        this.places.set(node, this.values.length);
        this.#readList(content);
      } else if (kind === "BinaryOperationNode" && name === "rightOperand") {
        this.read(evenList(node["operator"], content));
      } else {
        this.read(content);
      }
    }
    this.key += "}";
  }

  #readList(list: readonly unknown[]): void {
    this.key += "(";
    for (let index = 0; index < list.length; index += 1) {
      const value = list[index];
      // The check would look into it, and the key says nothing about what it finds.
      this.canBeKept &&= typeof value !== "object" || value === null;
      this.#readPlain(value);
    }
  }

  #readValue(value: unknown): void {
    const sent = storedFor(this.#engine, value);
    if (sent === undefined) {
      this.#readPlain(value);
      return;
    }
    // The server can get a type with it, which is a part of the text. The check takes none of them for a workspace.
    if (sent.type === undefined) {
      this.key += "v";
    } else {
      this.read(sent.type);
    }
    this.values.push(sent.value);
  }

  #readPlain(value: unknown): void {
    // The check asks only whether it is the workspace of the call. So the other one of somebody else is another form.
    const isOwn = value === this.#workspaceId;
    this.key += isOwn ? "w" : "v";
    this.values.push(isOwn ? this.#workspaceId : value);
  }
}

type Column = AliasedExpression<unknown, string>;
const builder = expressionBuilder<Record<string, Record<string, unknown>>, string>();
const columns = new Map<string, Column>();
/** Whoever asks chooses the order of the fields, and so which column gets which name. */
const mostColumns = 5000;

/**
 * For `select`: this column under this name, such as `t.title` as `value0`. Most lists ask for the same ones again and again, so each
 * is made once, and `formOf` need not read it again. It holds names and never a value.
 */
export function columnAs(column: string, name: string): Column {
  const key = `${column.length} ${column}${name}`;
  const known = columns.get(key);
  if (known !== undefined) {
    return known;
  }
  const made = builder.ref(column).as(name);
  const node = made.toOperationNode();
  const once: Column = Object.freeze({
    ...{ expression: made.expression, alias: made.alias, isAliasedExpression: true as const },
    toOperationNode: () => node,
  });
  remember(node);
  if (columns.size >= mostColumns) {
    columns.delete(columns.keys().next().value ?? "");
  }
  columns.set(key, once);
  return once;
}

/** Frozen before it is read, so what is known stays true. */
function remember(node: object): void {
  if (!isFrozenData(node)) {
    return;
  }
  // Neither the server nor the workspace counts here: a node with a value is not remembered.
  const reader = new FormReader("postgres", "", false);
  reader.read(node);
  if (reader.canBeKept && reader.values.length === 0) {
    pieces.set(node, reader.key);
  }
}

/** Freezes it all the way down. False if something in it could still say something else later, such as a getter. */
function isFrozenData(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return typeof value !== "function";
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    return false;
  }
  Object.freeze(value);
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(
    (one) => "value" in one && isFrozenData(one.value),
  );
}
