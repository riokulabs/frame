// Who asks (RFC 23 rule 36). It is written into the history.

export type Asker =
  | { readonly kind: "member"; readonly member: string }
  /** `token` is the ID of the token, and not of its secret. With `read`, every action is refused (RFC 39 rule 27). */
  | {
      readonly kind: "token";
      readonly token: string;
      readonly member: string;
      readonly scope: "everything" | "read";
      /**
       * The ID of the secret that began this request, for its jobs. The runner takes it off first: a repeat key and the
       * history are about the token, whichever of its secrets came.
       */
      readonly secret?: string;
    }
  /** `agents` goes from the first to the one that asks. */
  | { readonly kind: "agent"; readonly agents: readonly string[]; readonly member: string }
  /** `token` is the ID of the token. */
  | { readonly kind: "service"; readonly service: string; readonly token: string }
  | { readonly kind: "system"; readonly role: string };
