// What code says to call another server, and what it gets (RFC 48).

export type QueryValue = string | number | boolean;

export interface CallRequest {
  /** By default `GET`. */
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  /** Goes behind the path of the server's address. `{order}` in it is replaced by `values.order`. */
  readonly path: string;
  readonly values?: Readonly<Record<string, string | number>>;
  readonly query?: Readonly<Record<string, QueryValue | readonly QueryValue[]>>;
  readonly headers?: Readonly<Record<string, string>>;
  /** Any plain value. Sets `content-type`. Not together with `body`. */
  readonly json?: unknown;
  readonly body?: string | Uint8Array;
}

/** Whatever the server answered, also with 404 or 500. */
export interface CallAnswer {
  readonly status: number;
  /** With lowercase names. */
  readonly headers: Readonly<Record<string, string | readonly string[]>>;
  readonly bytes: Uint8Array;
  text(): string;
  /** Throws a `CallError` with the reason `unreadable` if the answer is no JSON. */
  json(): unknown;
}

export type CallReason = "unreachable" | "not_proven" | "too_slow" | "broken_off" | "too_large" | "unreadable";

export type CallCode =
  | "call.unknown_server"
  | "call.not_here"
  | "call.dry_run"
  | "call.no_answer_given"
  | "address.not_allowed"
  | "settings.not_set_up"
  | "call.failed";

/** There is no answer. Nothing of the request or the answer is in it. */
export class CallError extends Error {
  readonly code: CallCode;
  /** The name that the app or the plugin gave it. */
  readonly server: string;
  /** Only with `call.failed`. */
  readonly reason?: CallReason;

  constructor(code: CallCode, server: string, reason?: CallReason) {
    super(reason === undefined ? code : `${code}: ${reason}`);
    this.code = code;
    this.server = server;
    if (reason !== undefined) {
      this.reason = reason;
    }
  }
}

/** One of `servers` in `app.config.json` or in the manifest of a plugin. */
export interface ServerDescription {
  /** If the operator gives none. */
  readonly address?: string;
  /** In which header the secret goes, and what stands before it. */
  readonly secret?: { readonly header: string; readonly before?: string };
  /** How long a call may take. By default 10. */
  readonly seconds?: number;
  /** The app does not start without the address, and the secret if there is one. */
  readonly required?: boolean;
}
