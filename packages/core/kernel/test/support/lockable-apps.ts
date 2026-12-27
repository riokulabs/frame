// Apps in folders of their own, to lock and to load, and the lock file of one of them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { newFolder, writeFiles } from "./plugin-folders.ts";

/** The text of its `package.json` and of its manifest. */
export type Installed = [packageJson: string, manifest: string];
export const plugin = (version: string, key: string, more: object = {}): Installed => [
  JSON.stringify({ type: "module", version }),
  JSON.stringify({ module: "./index.js", key, format: 1, framework: "~0.0.0", ...more }),
];
export const nameOfFile = "plugins.lock.json";
export const lockOf = (app: string) => readFileSync(join(app, nameOfFile), "utf8");

/** An app in a new folder. Each plugin writes the file `ran` when its code runs. */
export function appWith(plugins: Record<string, Installed>, config: object = {}, folder = "app"): string {
  const app = newFolder(folder);
  writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", plugins: Object.keys(plugins), ...config }) });
  for (const [name, [packageJson, manifest]] of Object.entries(plugins)) {
    writeFiles(join(app, "node_modules", name), {
      "package.json": packageJson,
      "plugin.manifest.json": manifest,
      "index.js": 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");',
    });
  }
  return app;
}
export const ranIn = (app: string) =>
  readdirSync(join(app, "node_modules")).filter((name) => existsSync(join(app, "node_modules", name, "ran")));

const mail = { provides: { "comm.notify": "1.2.0" } };
export const survey = { requires: { "files.store": "^1.0", "comm.notify": "^1.0" } };
export const helpdesk: Record<string, Installed> = {
  survey: plugin("2.0.0", "survey", survey),
  "mail-a": plugin("1.4.1", "mail-a", mail),
  files: plugin("0.3.0", "files", { provides: { "files.store": "1.0.0" } }),
  "mail-b": plugin("3.0.0", "mail-b", mail),
};
export const providers = { "comm.notify": "mail-a" };
export const helpdeskLock = `{
  "format": 1,
  "capabilities": {
    "comm.notify": {
      "provider": "mail-a",
      "version": "1.2.0",
      "chosen": true
    },
    "files.store": {
      "provider": "files",
      "version": "1.0.0",
      "chosen": false
    }
  },
  "plugins": {
    "files": {
      "version": "0.3.0",
      "manifest": {
        "format": 1,
        "framework": "~0.0.0",
        "key": "files",
        "module": "./index.js",
        "provides": {
          "files.store": "1.0.0"
        }
      }
    },
    "mail-a": {
      "version": "1.4.1",
      "manifest": {
        "format": 1,
        "framework": "~0.0.0",
        "key": "mail-a",
        "module": "./index.js",
        "provides": {
          "comm.notify": "1.2.0"
        }
      }
    },
    "mail-b": {
      "version": "3.0.0",
      "manifest": {
        "format": 1,
        "framework": "~0.0.0",
        "key": "mail-b",
        "module": "./index.js",
        "provides": {
          "comm.notify": "1.2.0"
        }
      }
    },
    "survey": {
      "version": "2.0.0",
      "manifest": {
        "format": 1,
        "framework": "~0.0.0",
        "key": "survey",
        "module": "./index.js",
        "requires": {
          "comm.notify": "^1.0",
          "files.store": "^1.0"
        }
      }
    }
  }
}
`;
