// The names that people see, in place of those of the repository. Each name on npm stands in this list.

export const frame = "@riokulabs/frame";
/** Sends what an app measures. The framework loads it, if somebody has installed it. */
export const sender = "@riokulabs/frame-telemetry";

/** What each package of the repository is called outside. Any other one is a part of `@riokulabs/frame` that nobody can import. */
const outside: Readonly<Record<string, string>> = {
  sdk: frame,
  cli: frame, // The command comes with the package that everybody installs.
  testing: `${frame}/testing`,
  app: `${frame}/app`,
  telemetry: `${frame}/telemetry`, // Only for the package that sends.
  "frame-telemetry": sender,
  "auth-better": "@riokulabs/frame-auth-better",
  "edge-rest": "@riokulabs/frame-rest",
};

/** What is a package of its own: two plugins, and the one that sends what an app measures. Each uses the framework of the app. */
export const apart = ["auth-better", "edge-rest", "frame-telemetry"].map((folder) => ({
  folder,
  name: outside[folder] ?? "",
}));

/**
 * Node.js and TypeScript resolve `#ours/data` only inside the package. The scope of the repository belongs to nobody on npm,
 * so a name that stayed as it is could load the package of a stranger.
 */
export const withPublicNames = (code: string): string =>
  code.replaceAll(/@unpublished\/([a-z][a-z-]*)/gu, (_, name: string) => outside[name] ?? `#ours/${name}`);
