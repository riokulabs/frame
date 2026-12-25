// The form of a statement: all of its tree without the values (RFC 58, "What a request may cost the database"). Two
// statements with one form have the same text, and the check of their ties to the workspace gives the same for both.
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

/** Nothing for a statement that is better not kept. It reads each part once, as `plain` does. */
export function formOf(tree: unknown, engine: Engine, workspaceId: string): Form | undefined {
  const reader = new FormReader(engine, workspaceId);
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

  constructor(engine: Engine, workspaceId: string) {
    this.#engine = engine;
    this.#workspaceId = workspaceId;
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
