// Certificates for the mail server of the tests, made anew for each run, so no key is in the repo.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";

export interface Certificate {
  readonly key: string;
  readonly cert: string;
}

const folder = mkdtempSync(join(tmpdir(), "mail-certificates-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

function make(file: string, more: readonly string[]): Certificate {
  const [key, cert] = [join(folder, `${file}.key`), join(folder, `${file}.pem`)];
  const kind = ["-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2"];
  execFileSync("openssl", ["req", ...kind, "-keyout", key, "-out", cert, ...more], { stdio: "pipe" });
  return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
}

const authority = make("authority", ["-subj", "/CN=Authority of the tests"]);
const byAuthority = ["-CA", join(folder, "authority.pem"), "-CAkey", join(folder, "authority.key")];

/** Signed by an authority that this process trusts, as with NODE_EXTRA_CA_CERTS. `names`: `DNS:...` or `IP:...`. */
export const trusted = (file: string, ...names: string[]): Certificate =>
  make(file, [
    ...["-subj", "/CN=mail server", "-addext", `subjectAltName=${names.join(",")}`],
    ...["-addext", "basicConstraints=critical,CA:FALSE", ...byAuthority],
  ]);

/** Signed by nobody but itself. */
export const ofNobody = (file: string, name: string): Certificate =>
  make(file, ["-subj", "/CN=mail server", "-addext", `subjectAltName=${name}`]);

tls.setDefaultCACertificates([...tls.getCACertificates("default"), authority.cert]);
