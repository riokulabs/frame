// Questions that are built once for each form. After that, only their values are filled in (RFC 82).
import { CastNode, type Compilable, type OperationNode, ValueNode } from "kysely";
import type { Engine } from "../connect/connect.ts";
import { aboutQuery, type NewPart } from "../trace/trace.ts";
import { asKept, type Keeping, sameStatement } from "./kept.ts";
import { held, type InSql, type Sent, type Slot, type SlotOf } from "./slots.ts";
import { checkedTree } from "./tied.ts";
import { sqlFrom, toSql } from "./to-sql.ts";
import { asParameter, asStored, storedFor } from "./values.ts";

export interface Question<Given, About> {
  /** Says all that the text depends on but the values. Two questions with one form have the same `make`. */
  readonly form: string;
  readonly given: Given;
  /** `about` is kept with the texts, so it holds no value either. */
  make(slotOf: SlotOf<Given>): Made<About>;
}
interface Made<About> {
  readonly statements: readonly Compilable<unknown>[];
  readonly about: About;
}
interface Statement {
  readonly sql: string;
  readonly parameters: readonly unknown[];
}

interface Asked<Given> {
  readonly ask: (given: Given) => unknown;
  readonly answer: unknown;
}
/** Where one parameter comes from. */
type Source<Given> = { readonly read: (given: Given) => unknown } | "workspace" | { readonly constant: unknown };
interface Text<Given> {
  readonly sql: string;
  readonly sources: readonly Source<Given>[];
  readonly part: NewPart;
}
interface Prepared<Given, About> {
  readonly about: About;
  readonly texts: readonly Text<Given>[];
  /** It fits other values only if each of these has the same answer. */
  readonly asked: readonly Asked<Given>[];
}

const mostPrepared = 1000;
/** Of one form. */
const mostAnswers = 8;
const longestForm = 10_000; // characters
const mostSources = 2000;

/** Those of one opened database. */
export class PreparedQuestions {
  readonly #forms = new Map<string, Prepared<never, unknown>[]>();
  #count = 0;

  find<Given, About>({ form, given }: Question<Given, About>): Prepared<Given, About> | undefined {
    // Who has the same form has the same `make`, and so the same types.
    const all = this.#forms.get(form) as Prepared<Given, About>[] | undefined;
    const found = all?.find(({ asked }) => asked.every(({ ask, answer }) => ask(given) === answer));
    if (all !== undefined && found !== undefined) {
      this.#forms.delete(form);
      this.#forms.set(form, all);
    }
    return found;
  }

  keep<Given, About>(form: string, one: Prepared<Given, About>): void {
    const all = this.#forms.get(form) ?? [];
    const isLong = form.length > longestForm || one.texts.some(({ sources }) => sources.length > mostSources);
    if (isLong || all.length >= mostAnswers) {
      return;
    }
    all.push(one);
    this.#count += 1;
    this.#forms.set(form, all);
    // The form that nobody used for the longest time goes first.
    for (const [oldest, { length }] of this.#forms) {
      if (this.#count <= mostPrepared) {
        break;
      }
      this.#forms.delete(oldest);
      this.#count -= length;
    }
  }
}

/** Stands in the tree in the place of a value. */
class Place {
  readonly number: number;

  constructor(number: number) {
    this.number = number;
  }
}

/** Notes what the text asks about a value, and where it wants it. The values are gone from here once the statements stand. */
class Noting<Given> {
  readonly asked: Asked<Given>[] = [];
  readonly sent: ((given: Given) => unknown)[] = [];
  readonly #engine: Engine;
  #given: { readonly values: Given } | undefined;

  constructor(engine: Engine, given: Given) {
    this.#engine = engine;
    this.#given = { values: given };
  }

  end(): void {
    this.#given = undefined;
  }

  slotOf<T>(read: (given: Given) => T): Slot<T> {
    return {
      ask: <A extends number | boolean>(question: (value: T) => A) => this.#answerTo((given) => question(read(given))),
      send: <S extends Sent>(change: (value: T) => S) => {
        const engine = this.#engine;
        const sentFor = (given: Given) => partsOf(engine, change(read(given)));
        const { type } = sentFor(this.#values());
        if (type !== undefined) {
          // The type is a part of the text, such as the digits of a decimal behind its point.
          this.#answerTo((given) => JSON.stringify(sentFor(given).type));
        }
        const value = ValueNode.create(new Place(this.sent.length));
        this.sent.push((given) => sentFor(given).value);
        return asStored(type === undefined ? value : CastNode.create(value, type)) as InSql<S>;
      },
    };
  }

  #answerTo<A>(ask: (given: Given) => A): A {
    const answer = ask(this.#values());
    this.asked.push({ ask, answer });
    return answer;
  }

  #values(): Given {
    if (this.#given === undefined) {
      throw new TypeError("The statement stands already, so nobody can ask for a value of it.");
    }
    return this.#given.values;
  }
}

function partsOf(engine: Engine, sent: Sent): { readonly value: unknown; readonly type?: OperationNode } {
  if (typeof sent !== "object" || sent === null) {
    return { value: sent };
  }
  const node = sent.toOperationNode();
  if (!ValueNode.is(node)) {
    throw new TypeError("Only a value can stand in the place of a value.");
  }
  return storedFor(engine, node.value) ?? { value: node.value };
}

interface At {
  readonly engine: Engine;
  readonly workspaceId: string;
  /** For traces: the collection of a table. */
  readonly collectionOf: (table: string) => string | undefined;
}

function prepare<Given, About>(
  { engine, workspaceId, collectionOf }: At,
  { given, make }: Pick<Question<Given, About>, "given" | "make">,
): Prepared<Given, About> {
  const noting = new Noting(engine, given);
  try {
    const { statements, about } = make((read) => noting.slotOf(read));
    const texts = statements.map((statement): Text<Given> => {
      const tree = checkedTree(statement, engine, workspaceId);
      const { sql, parameters } = sqlFrom(tree, engine);
      const sources = parameters.map((one) => sourceOf(noting, workspaceId, one));
      return { sql, sources, part: aboutQuery(tree, collectionOf) };
    });
    return { about, texts, asked: noting.asked };
  } finally {
    noting.end();
  }
}

function sourceOf<Given>({ sent }: Noting<Given>, workspaceId: string, parameter: unknown): Source<Given> {
  if (parameter instanceof Place) {
    const read = sent[parameter.number];
    if (read === undefined) {
      throw new TypeError("A place in the statement belongs to no value.");
    }
    return { read };
  }
  // The check has tied each table to it. A value of the question never stands here by itself, so it is no other one.
  return parameter === workspaceId ? "workspace" : { constant: asParameter(parameter) };
}

function filled<Given>({ sql, sources }: Text<Given>, workspaceId: string, given: Given): Statement {
  const parameters = sources.map((source) =>
    source === "workspace" ? workspaceId : "read" in source ? asParameter(source.read(given)) : source.constant,
  );
  return asKept({ sql, parameters });
}

/** What is ready to be sent. */
export interface Ready<Given, About> {
  readonly about: About;
  /** How many statements there are. */
  readonly count: number;
  /** One of them, for these values: those of the question, or others that change no answer. */
  statementFor(index: number, given: Given): { readonly statement: Statement; readonly part: NewPart };
}
export interface Preparing extends At {
  readonly questions: PreparedQuestions;
  readonly keeping: Keeping;
}

/** The kept one if there is one that fits, and otherwise a new one. With "anew" none is kept, and with "compared" each is built as well. */
export function readyFor<Given, About>(at: Preparing, question: Question<Given, About>): Ready<Given, About> {
  const { questions, keeping, workspaceId } = at;
  if (keeping === "anew") {
    return builtFor(at, question);
  }
  const known = questions.find(question);
  const ready = known ?? prepare(at, question);
  if (known === undefined) {
    questions.keep(question.form, ready);
  }
  const { about, texts } = ready;
  return {
    ...{ about, count: texts.length },
    statementFor(index, given) {
      const text = textAt(texts, index);
      const statement = filled(text, workspaceId, given);
      if (keeping === "compared") {
        sameStatement(statement, builtFor(at, { ...question, given }).statementFor(index, given).statement);
      }
      return { statement, part: text.part };
    },
  };
}

/** Built for these values alone. */
function builtFor<Given, About>(at: At, { given, make }: Question<Given, About>): Ready<Given, About> {
  const { engine, workspaceId, collectionOf } = at;
  const madeFor = (values: Given) => make((read) => held(read(values)));
  const first = madeFor(given);
  return {
    ...{ about: first.about, count: first.statements.length },
    statementFor(index, values) {
      const { statements } = values === given ? first : madeFor(values);
      const tree = checkedTree(textAt(statements, index), engine, workspaceId);
      return { statement: toSql(tree, engine), part: aboutQuery(tree, collectionOf) };
    },
  };
}

function textAt<T>(texts: readonly T[], index: number): T {
  const text = texts[index];
  if (text === undefined) {
    throw new TypeError("The question has no such statement.");
  }
  return text;
}
