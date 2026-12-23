// A secret that a plugin gets, and that does not show itself (RFC 10 rule 32).
import { inspect } from "node:util";
import type { Secret } from "@unpublished/contracts";

const shown = "[secret]";

class HiddenText implements Secret {
  // Not `private`: that is a property like any other when the program runs.
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  reveal(): string {
    return this.#text;
  }

  toString(): string {
    return shown;
  }

  toJSON(): string {
    return shown;
  }

  [inspect.custom](): string {
    return shown;
  }
}

// Every plugin with a secret can reach these two, and could otherwise read the secrets of the others.
Object.freeze(HiddenText.prototype);
Object.freeze(HiddenText);

export const isSecret = (value: unknown): value is Secret => value instanceof HiddenText;

/** Frozen, because two plugins with one reference get the same one (rule 37). */
export const createSecret = (text: string): Secret => Object.freeze(new HiddenText(text));
