// Which release of an app runs. Each entry of the log says it (RFC 30 rule 7).
import type { AppMode } from "@unpublished/contracts";
import { versionIn } from "@unpublished/kernel";

/** An app runs without it, but nobody can tell the entries of two releases apart. */
export interface ReleaseWarning {
  readonly code: "app.release_missing";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

const form = /^[A-Za-z0-9.+-]{1,64}$/;
export const fitsAsVersion = (version: string): boolean => form.test(version);

/** The `version` in the `package.json` beside `app.config.json`, or `unknown`. Read it once, at the start. */
export async function releaseOf(
  appFolder: string,
  mode: AppMode,
): Promise<{ readonly release: string; readonly warning?: ReleaseWarning }> {
  const version = await versionIn(appFolder);
  if (version !== null && fitsAsVersion(version)) {
    return { release: version };
  }
  if (mode === "development") {
    return { release: "unknown" };
  }
  const warning: ReleaseWarning = {
    code: "app.release_missing",
    message: 'The app does not say which release it is, so its log says "unknown".',
    where: ["package.json"],
    fix: 'write a "version" in the package.json of the app: 1 to 64 letters, digits, ".", "+" and "-".',
  };
  return { release: "unknown", warning };
}
