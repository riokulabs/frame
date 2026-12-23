// Who asks (RFC 23 rule 36). `data` writes it into the history.

export type Asker =
  | { readonly kind: "member"; readonly member: string }
  | { readonly kind: "token"; readonly token: string; readonly member: string }
  /** `agents` goes from the first to the one that asks. */
  | { readonly kind: "agent"; readonly agents: readonly string[]; readonly member: string }
  /** `token` is the ID of the token. */
  | { readonly kind: "service"; readonly service: string; readonly token: string }
  | { readonly kind: "system"; readonly role: string };
