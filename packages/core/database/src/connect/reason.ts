// Why a connection could not be made, as a code and nothing else (RFC 20 rule 39).

/** From here on, the numbers are those of the driver for MariaDB itself, and say nothing of the server. */
const firstOfDriver = 45000;

/** What Node.js calls a certificate that it does not accept, such as `SELF_SIGNED_CERT_IN_CHAIN`. */
export function certificateCode(error: unknown): string | undefined {
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  return /^[A-Z_]*CERT[A-Z_]*$|^UNABLE_TO_[A-Z_]+$/.test(code) ? code : undefined;
}

/** The code says why nobody can sign in. Nothing else of the error goes further: its text has the account and the address. */
export const codeAlone = (code: string | number | undefined) =>
  code === undefined || (typeof code === "number" && code > firstOfDriver) ? undefined : { code };

/** Whether Node.js did not find a package. No waiting helps then, as it does for a server that is away. */
export const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ERR_MODULE_NOT_FOUND";
