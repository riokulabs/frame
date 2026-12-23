// Where the records of a workspace are (RFC 35 rule 14).

export interface Place {
  /** Absent: the shared database. `home` says to which app the database belongs (RFC 35 rule 34). */
  readonly isolated?: { readonly database: string; readonly home: string };
  readonly epoch: number;
}

/** `fresh`: nothing that was kept counts (RFC 35 rule 13). `undefined`: there is no such workspace. */
export type PlaceOf = (workspaceId: string, fresh: boolean) => Promise<Place | undefined>;
