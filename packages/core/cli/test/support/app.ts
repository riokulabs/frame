// A whole app in a folder of its own, with a collection, an action and the plugins that a test gives it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lockApp } from "@unpublished/kernel";

const packages = join(import.meta.dirname, "../../../../../node_modules/@unpublished");

export const note = {
  ...{ format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace", title: "text" },
  fields: [{ id: "fld_text", name: "text", type: "string", max: 200, required: true, personal: true }],
};

/** `actions/add.ts`. `writes` is what the action says it writes. */
export const action = (writes = "note") => `import { defineAction, string } from "@unpublished/sdk";
export const add = defineAction("note.add", {
  summary: "Write a note",
  input: { text: string({ required: true, max: 200 }) },
  output: {},
  writes: ["${writes}"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.note.create({ text: input.text });
    return {};
  },
});
`;

/** `before` runs when the plugin is loaded. */
export const plugin = (key: string, before = "") => `import { definePlugin } from "@unpublished/sdk";
${before}
export default definePlugin({ key: "${key}" });
`;

/** `plugins`: the code of each, by its key. `files`: more files, or others in place of those that every app has. */
export async function appWith(
  plugins: Record<string, string> = {},
  files: Record<string, unknown> = {},
): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), "check-"));
  const all: Record<string, unknown> = {
    "package.json": { name: "desk", private: true, type: "module" },
    "app.config.json": {
      app: "desk",
      plugins: Object.keys(plugins),
      settings: { core: { databaseEngine: "postgres" } },
    },
    "schema/note.json": note,
    "actions/add.ts": action(),
  };
  for (const [key, code] of Object.entries(plugins)) {
    all[`node_modules/${key}/package.json`] = { name: key, version: "1.0.0", type: "module" };
    all[`node_modules/${key}/plugin.manifest.json`] = { format: 1, framework: "~0.0.0", key, module: "./index.js" };
    all[`node_modules/${key}/index.js`] = code;
  }
  for (const [path, content] of Object.entries({ ...all, ...files })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), typeof content === "string" ? content : JSON.stringify(content));
  }
  mkdirSync(join(folder, "node_modules"), { recursive: true });
  symlinkSync(packages, join(folder, "node_modules/@unpublished"));
  const locked = await lockApp(folder);
  if (!locked.ok) {
    throw new Error(JSON.stringify(locked.problems));
  }
  return folder;
}

/** Every file with what it holds and when it was changed. No link is followed: it leads to all of our packages. */
export const filesOf = (folder: string): unknown[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory()
      ? filesOf(path)
      : entry.isFile()
        ? [[path, statSync(path).mtimeMs, readFileSync(path, "utf8")]]
        : [];
  });
