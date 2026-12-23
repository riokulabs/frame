// The list of all workspaces, as `control-plane` reaches it (RFC 35).

export interface DirectoryRow {
  readonly id: string;
  readonly name: string;
  /** Absent: the shared one. */
  readonly database?: string;
  readonly state: "provisioning" | "active";
  readonly epoch: number;
}

export interface Directory {
  /** Its own name, as the server gives it: the home of RFC 35 rule 34. */
  readonly home: string;
  find(by: { readonly id: string } | { readonly name: string }): Promise<DirectoryRow | undefined>;
  /** By ID. */
  list(): Promise<readonly DirectoryRow[]>;
  /** By name. */
  add(row: DirectoryRow): Promise<"added" | "there">;
  activate(id: string): Promise<void>;
  close(): Promise<void>;
}
