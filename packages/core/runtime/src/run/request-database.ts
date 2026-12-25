// The database as one request for a route sees it. Whatever asks for this request, asks through this object: the look-up
// of the member, the roles and the records. So nothing reaches the database before the first question, and what one
// request may cost can be limited in this one place.
import type { Database } from "@unpublished/database";

/** The answer is sent, or whoever asked is gone. */
export class RequestEnded extends TypeError {
  constructor() {
    super("This request has its answer already, so its data cannot be used any more.");
  }
}

export interface RequestDatabase {
  readonly database: Database;
  /** From then on, each question rejects. Code can keep what it got, and nobody would check its rights any more. */
  end(): void;
}

export function databaseForRequest(database: Database): RequestDatabase {
  let hasEnded = false;
  return {
    database: {
      engine: database.engine,
      async read(workspaceId, run, options) {
        if (hasEnded) {
          throw new RequestEnded();
        }
        return database.read(workspaceId, run, options);
      },
      async transaction() {
        throw new TypeError("This route only reads. It cannot change anything.");
      },
      async close() {
        throw new TypeError("A request cannot close the database of its app.");
      },
    },
    end() {
      hasEnded = true;
    },
  };
}
