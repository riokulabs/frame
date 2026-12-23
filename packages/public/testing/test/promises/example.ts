// A package that holds a file of promises, for the tests beside this file.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { readPromises } from "../../src/promises/promises.ts";

export const root = mkdtempSync(join(tmpdir(), "promises-"));
after(() => rmSync(root, { recursive: true }));
writeFileSync(join(root, "outside.js"), "");

export const example = {
  format: 1,
  capability: "comm.notify",
  operations: { send: "1.0.0" },
  promises: { accent: "1.0.0", answer: "1.0.0", repeat: "1.1.0" },
  module: "./dist/promises.js",
};
/** Reads a package that holds this file of promises: a text, or what differs from the example. */
export function read(file: string | Buffer | object, manifest: string | object = { version: "1.1.0", type: "module" }) {
  const folder = mkdtempSync(join(root, "package-"));
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  };
  write("package.json", typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  write("dist/promises.js", 'throw new Error("nobody loads this");');
  write("broken/package.json", "{");
  write("broken/promises.js", "");
  symlinkSync(join(root, "outside.js"), join(folder, "dist/link.js"));
  const isWhole = typeof file === "string" || Buffer.isBuffer(file);
  write("capability.manifest.json", isWhole ? file : JSON.stringify({ ...example, ...file }));
  return readPromises({ name: "@example/notify", folder });
}
export const problem = ([message, fix]: Fault) => ({
  code: "contract.invalid_promises",
  plugins: ["@example/notify"],
  message,
  where: ["@example/notify: capability.manifest.json"],
  fix: `tell the author of @example/notify: ${fix}`,
});
export type Fault = [message: string, fix: string];
export const refused = (...faults: Fault[]) => ({
  ok: false,
  capability: "comm.notify",
  problems: faults.map(problem),
});
export const unreadable = (...faults: Fault[]) => ({ ok: false, problems: faults.map(problem) });
export const declared = {
  package: "@example/notify",
  version: "1.1.0",
  capability: "comm.notify",
  operations: [{ name: "send", since: "1.0.0" }],
  promises: [
    { name: "accent", since: "1.0.0" },
    { name: "answer", since: "1.0.0" },
    { name: "repeat", since: "1.1.0" },
  ],
  module: "./dist/promises.js",
};
export const { module: _, ...withoutModule } = declared;
export const inIt = (what: string) => `In the promises of @example/notify, ${what}.`;
