// Runs what an app adds to the answer of a plugin.
import { type Can, type EdgeAnswer, type ReadAccess, Redirect, Reply, untilCanEnds } from "@unpublished/contracts";
import type { AddressPart } from "../address.ts";
import { placeholdersIn } from "../address-tree.ts";
import { routeAnswerFrom, safeAsPage, UnsendableAnswer } from "../answer.ts";
import type { QueryPart } from "../input.ts";
import { orRefusal, type RouteRun, readingWith } from "../run-route.ts";

export interface Extension {
  readonly name: string;
  readonly file: string;
  readonly parts: readonly AddressPart[];
  readonly after: (input: object) => unknown;
}
export interface ExtendedAnswer extends Pick<RouteRun, "collections" | "life" | "services"> {
  /** What whoever asks may see. */
  readonly read: ReadAccess;
  /** Answers for them. */
  readonly hasRight: Can;
  readonly path: readonly string[];
  readonly query: readonly QueryPart[];
}

/** Gives the answer as this one leaves it. It throws what its code throws. */
export async function extendAnswer(
  { parts, after }: Extension,
  answer: EdgeAnswer,
  run: ExtendedAnswer,
): Promise<EdgeAnswer> {
  const { path, query } = run;
  const { ofCode, data, can, use } = readingWith(run.read, run);
  const input = Object.freeze({
    params: Object.freeze(Object.fromEntries(placeholdersIn(parts, path))),
    query: textsIn(query),
    answer: valueIn(answer),
    data,
    can,
    use,
  });
  return withValue(answer, await orRefusal(() => untilCanEnds(ofCode, () => after(input))));
}

const textsIn = (query: readonly QueryPart[]) =>
  Object.freeze(
    Object.fromEntries(
      [...Map.groupBy(query, ([name]) => name)].map(([name, all]) => {
        const texts = all.map(([, text]) => text);
        return [name, texts.length === 1 ? texts[0] : Object.freeze(texts)];
      }),
    ),
  );

/** In small letters. */
const headersOf = ({ headers = {} }: EdgeAnswer) =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

/** Also with a word about the letters behind it, as some plugins write it. */
const isJson = /^application\/json\s*(?:;|$)/iu;

function valueIn(answer: EdgeAnswer): unknown {
  const type = headersOf(answer)["content-type"];
  if (typeof answer.body !== "string" || !isJson.test(String(type ?? ""))) {
    return undefined;
  }
  return JSON.parse(answer.body);
}

const hasNoBody = [204, 205, 304];

function withValue(answer: EdgeAnswer, given: unknown): EdgeAnswer {
  if (given === undefined) {
    return answer;
  }
  if (given instanceof Response || given instanceof Redirect) {
    const fix = "return the value, or reply(value, { status, headers }). For another answer, use replace.";
    throw new UnsendableAnswer("returned a whole answer from after", fix);
  }
  const { headers, body } = routeAnswerFrom(given);
  const status = (given instanceof Reply ? given.options.status : undefined) ?? answer.status;
  const isKept = given instanceof Reply && given.value === undefined;
  const { body: before, ...others } = answer;
  const sent = isKept ? before : body;
  // Looked at as a whole: `reply` can call the value that the plugin gave a page.
  return safeAsPage({
    ...others,
    status,
    headers: { ...headersOf(answer), ...headers },
    ...(sent !== undefined && !hasNoBody.includes(status) && { body: sent }),
  });
}
