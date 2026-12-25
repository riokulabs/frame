// How a route says that its messages are signed by another program, such as Stripe. Nothing here checks anything: every
// mistake is reported when the app is prepared.

/** A signature that no scheme of the framework knows: always HMAC-SHA-256, with the text of the secret as the key. */
export interface SignatureForm {
  /** The header with the signature. */
  readonly header: string;
  /** What stands before the signature in it, such as "sha256=". */
  readonly prefix?: string;
  readonly encoding: "hex" | "base64";
  /** The header with the time in seconds. Then a message counts for 5 minutes. */
  readonly time?: string;
  /** The header with the ID of the message. */
  readonly id?: string;
  /** The text that is signed, such as "v0:{time}:{body}". Without it, the body alone. */
  readonly signs?: string;
}
/** Made by `signature`, or `stripe` or `standardWebhooks`. */
export interface SignatureScheme {
  readonly scheme: "stripe" | "standardWebhooks" | "signature";
  readonly form?: SignatureForm;
}
/** Made by `signed`, for `from` of a route. */
export interface SignedBy {
  readonly scheme: SignatureScheme;
  readonly secret: string;
}

export const stripe: SignatureScheme = Object.freeze({ scheme: "stripe" });
/** That of https://www.standardwebhooks.com, which many senders use. Its secret begins with "whsec_". */
export const standardWebhooks: SignatureScheme = Object.freeze({ scheme: "standardWebhooks" });

/** For every other sender. */
export const signature = (form: SignatureForm): SignatureScheme => ({ scheme: "signature", form });

/**
 * `secret` names the place of the secret, such as "env:STRIPE_SECRET", and never holds it. A plugin names a setting of its own
 * that its manifest marks as a secret, such as "setting:webhookSecret".
 */
export const signed = (
  scheme: SignatureScheme,
  { secret }: { readonly secret: `env:${string}` | `file:${string}` | `setting:${string}` },
): SignedBy => ({
  scheme,
  secret,
});
