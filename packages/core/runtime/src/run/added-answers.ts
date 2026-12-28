// Runs what an app adds to the answers of its plugins, with the rights of whoever asks.
import type { Asker } from "@unpublished/access";
import type { AppServices, EdgeAnswer } from "@unpublished/contracts";
import type { AddToAnswer, ExtendedRequest } from "@unpublished/http";
import { type ExtendedAnswer, type Extension, extendAnswer, routeKind } from "@unpublished/routes";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { ReadingRequest } from "./edge-context.ts";
import { shownRoute } from "./logged-route.ts";
import { nameRequest } from "./request-context.ts";
import { duringRequest } from "./request-place.ts";
import { lateCause, type RouteOptions, readingAs, rightsOfCaller, whatFailed } from "./routes.ts";

interface AddOptions extends Pick<RouteOptions, "show" | "report" | "runsOn"> {
  readonly services: AppServices;
  readonly reading: () => ReadingRequest;
}

export function addToAnswers(
  app: PreparedApp,
  { services, reading, show, report, runsOn }: AddOptions,
): (request: ExtendedRequest<Asker>) => AddToAnswer | undefined {
  const { changed } = app.entries.of(routeKind);
  const collections = [...app.model.collections, ...app.model.core].map(({ name }) => name);
  const nameInLog = ({ name, file }: Extension) => (app.app.holdsSecret(name) ? `in ${file}` : name);

  async function add(extension: Extension, answer: EdgeAnswer, request: Omit<ExtendedAnswer, "life">) {
    const route = nameInLog(extension);
    nameRequest({ route });
    let isOver = false;
    const life = {
      get isOver() {
        return isOver;
      },
      get isAnswered() {
        return isOver;
      },
      // Only a question after its end is never answered, and this code does not count any more then. Others may still run.
      heldForGood: () => {},
      askedLate: () => report({ route, error: show(new Error("asked late")), known: lateCause }),
    };
    try {
      // It counts as code of this request, also when it runs on after whoever asked has left.
      const run = () => extendAnswer(extension, answer, { ...request, life });
      return { answer: await duringRequest(run, () => runsOn({ route })) };
    } catch (error) {
      const { failure, isFault, known } = whatFailed(error, shownRoute(extension, app.app));
      if (isFault && !reading().isBecauseLeft(error)) {
        report({ route, error: show(error), ...(known && { known }) });
      }
      return { failure };
    } finally {
      isOver = true;
    }
  }

  return ({ method, path, query, workspaceId, asker }) => {
    const extensions = changed.extensionsAt(method, path);
    if (extensions.length === 0) {
      return undefined;
    }
    return async (given, { failed, signal }) => {
      const records = reading();
      const read = readingAs({ workspaceId, bearers: records.bearersOf(asker), asker }, records);
      const hasRight = rightsOfCaller(app, { member: { workspaceId, asker }, records });
      let answer = given;
      for (const extension of extensions) {
        // A refusal comes out as it was. And for whoever has left, the place of the request may be gone already.
        if (answer.status >= 400 || signal.aborted) {
          break;
        }
        const added = await add(extension, answer, { path, query, collections, services, read, hasRight });
        answer = added.answer ?? failed(added.failure);
      }
      return answer;
    };
  };
}
