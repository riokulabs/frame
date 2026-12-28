// Why a mail was not sent (RFC 51, rule 20). The error of the library ends here: its text can hold the address.

export type NotSent =
  "not_reached" | "not_encrypted" | "not_trusted" | "login_refused" | "refused" | "too_many" | "stopped";

export type Sent = { readonly ok: true } | { readonly ok: false; readonly reason: NotSent };

/** The reason for an error of nodemailer. What nobody knows counts as not reached. */
export function reasonOf(error: unknown): NotSent {
  const { code, originalCode, command, responseCode } = Object(error) as Record<string, unknown>;
  switch (code) {
    case "ETLS":
      return "not_encrypted";
    case "EAUTH":
      return "login_refused";
    case "EENVELOPE":
    case "EMESSAGE":
      return "refused";
    case "ESOCKET":
      return socketReason(String(originalCode));
    case "ECONNECTION":
      // A server that does not know EHLO cannot offer STARTTLS. 421 only says that it closes.
      return command === "EHLO" && Number(responseCode) >= 500 ? "not_encrypted" : "not_reached";
    default:
      return "not_reached";
  }
}

// Node.js gives three kinds of names: ECONNRESET and the like for the network, ERR_SSL_... for the encryption, and for a
// certificate the names of OpenSSL, such as DEPTH_ZERO_SELF_SIGNED_CERT, or its own for a wrong name.
function socketReason(code: string): NotSent {
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID") {
    return "not_trusted";
  }
  if (code === "EPROTO" || /^ERR_(?:SSL|TLS)_/u.test(code)) {
    return "not_encrypted";
  }
  return code === "undefined" || /^(?:E[A-Z\d]+|ERR_\w+)$/u.test(code) ? "not_reached" : "not_trusted";
}
