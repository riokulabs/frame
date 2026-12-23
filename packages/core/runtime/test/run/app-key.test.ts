// The key of an app in development (RFC 31 rule 12).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import files, { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { inspect, promisify } from "node:util";
import { appKeyFor } from "../../src/run/app-key.ts";

const execute = promisify(execFile);
const form = /^[A-Za-z0-9_-]{43}$/;
const good = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN-_0";

async function appFolder(t: TestContext, appKey?: string | Buffer) {
  const folder = await mkdtemp(join(tmpdir(), "app-key-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, ".run/app-key");
  if (appKey !== undefined) {
    await mkdir(join(folder, ".run"));
    await writeFile(path, appKey, { mode: 0o600 });
  }
  return { folder, path };
}
const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

/** The key is good for this process alone, and nobody is told what it is. */
async function assertNotKept({ folder, path }: { folder: string; path: string }, reason: string) {
  const { key, warning } = await appKeyFor(folder);
  assert.match(key.reveal(), form);
  assert.deepEqual(warning, {
    code: "security.key_not_kept",
    message: `The key of this app could not be kept: ${reason}.\nAfter the next start, nothing can read what is encrypted now.`,
    where: [path],
    fix: "let the app write to .run, and take away what is in the place of app-key.",
  });
}

test("makes a key, keeps its text for the owner alone, and gives the same one at the next start", async (t) => {
  const before = process.umask(0);
  t.after(() => process.umask(before));
  const { folder, path } = await appFolder(t);
  const { key, warning } = await appKeyFor(folder);
  assert.equal(warning, undefined);
  assert.match(key.reveal(), form);
  assert.equal(await readFile(path, "utf8"), key.reveal());
  assert.equal(await modeOf(path), 0o600);
  assert.equal(await modeOf(join(folder, ".run")), 0o700);
  assert.deepEqual((await readdir(join(folder, ".run"))).sort(), [".gitignore", "app-key"]);
  assert.equal((await appKeyFor(folder)).key.reveal(), key.reveal());
  const other = await appFolder(t);
  assert.notEqual((await appKeyFor(other.folder)).key.reveal(), key.reveal());
});

test("with core.appKey, reads and writes nothing", async (t) => {
  const { folder } = await appFolder(t);
  const own = { reveal: () => "x" };
  assert.deepEqual(await appKeyFor(folder, own), { key: own });
  assert.deepEqual(await readdir(folder), []);
});

test("a file that holds no such text is replaced", async (t) => {
  const wrong = [
    ...["", "12345", good.slice(1), `${good}a`, good.replace("-", "+"), good.replace("_", "/")],
    ...[` ${good}`, `${good}\n\n`, `${good}\n${"x".repeat(100)}`, Buffer.alloc(32, 200)],
  ];
  for (const text of wrong) {
    const { folder, path } = await appFolder(t, text);
    const { key, warning } = await appKeyFor(folder);
    assert.equal(warning, undefined);
    assert.match(key.reveal(), form);
    assert.equal(await readFile(path, "utf8"), key.reveal());
    assert.equal(await modeOf(path), 0o600);
    assert.equal((await readdir(join(folder, ".run"))).filter((name) => name.endsWith(".tmp")).length, 0);
    assert.equal((await appKeyFor(folder)).key.reveal(), key.reveal());
  }
});

test("a key with a line break behind it, or that others could read, is kept", async (t) => {
  for (const text of [good, `${good}\n`, `${good}\r\n`]) {
    const { folder, path } = await appFolder(t, text);
    await chmod(path, 0o644);
    const { key, warning } = await appKeyFor(folder);
    assert.equal(warning, undefined);
    assert.equal(key.reveal(), good);
    assert.equal(await readFile(path, "utf8"), text);
    assert.equal(await modeOf(path), 0o600);
  }
});

test("nobody else can write in .run afterwards", async (t) => {
  const { folder } = await appFolder(t, good);
  const run = join(folder, ".run");
  await chmod(run, 0o777);
  assert.equal((await appKeyFor(folder)).key.reveal(), good);
  assert.equal(await modeOf(run), 0o755);
});

test("several processes at once have one key, the one in the file", async (t) => {
  const program = `import { appKeyFor } from ${JSON.stringify(new URL("../../src/run/app-key.ts", import.meta.url).href)};
    const { key, warning } = await appKeyFor(process.argv[1]);
    process.stdout.write(warning === undefined ? key.reveal() : warning.message);`;
  for (const before of [undefined, "12345"]) {
    const { folder, path } = await appFolder(t, before);
    const run = () => execute(process.execPath, ["--input-type=module", "--eval", program, folder]);
    const outputs = await Promise.all([run(), run(), run(), run()]);
    const text = await readFile(path, "utf8");
    assert.match(text, form);
    assert.deepEqual(
      outputs.map(({ stdout }) => stdout),
      [text, text, text, text],
    );
  }
});

test("many calls at once have one key, whatever was there", async (t) => {
  for (let round = 0; round < 20; round += 1) {
    const { folder, path } = await appFolder(t, round % 2 === 0 ? undefined : "12345");
    const keys = await Promise.all(Array.from({ length: 12 }, () => appKeyFor(folder)));
    const text = await readFile(path, "utf8");
    assert.deepEqual([...new Set(keys.map(({ key }) => key.reveal()))], [text]);
  }
});

test("a rival that does everything between two steps has the same key, and no step shows it to others", async (t) => {
  const { link, open, rename } = files;
  let steps = 0;
  let rivalAt = 0;
  let rival = async () => {};
  const nextStep = async () => {
    steps += 1;
    if (steps === rivalAt) {
      await rival();
    }
  };
  const withRival = (step: typeof link) => async (from: string, to: string) => {
    if (!to.endsWith(".gitignore")) {
      assert.equal(await modeOf(from), 0o600);
      await nextStep();
    }
    await step(from, to);
  };
  t.mock.method(files, "open", async (...given: Parameters<typeof open>) => {
    try {
      return await open(...given);
    } finally {
      if (String(given[0]).endsWith("app-key")) {
        await nextStep(); // The rival can replace what is open here.
      }
    }
  });
  t.mock.method(files, "link", withRival(link as typeof link));
  t.mock.method(files, "rename", withRival(rename as typeof link));
  for (const [before, count] of [
    [undefined, 3],
    ["12345", 5],
  ] as const) {
    for (rivalAt = 1; rivalAt <= count; rivalAt += 1) {
      const { folder, path } = await appFolder(t, before);
      let other: string | undefined;
      rival = async () => {
        other = (await appKeyFor(folder)).key.reveal();
      };
      steps = 0;
      const { key } = await appKeyFor(folder);
      assert.ok(steps >= rivalAt, "The rival never ran.");
      assert.equal(other, key.reveal());
      assert.equal(await readFile(path, "utf8"), other);
      assert.deepEqual(
        (await readdir(join(folder, ".run"))).filter((name) => name.endsWith(".tmp")),
        [],
      );
    }
  }
});

test("what a process left behind that ended while it wrote is never taken for a key", async (t) => {
  const { folder, path } = await appFolder(t);
  await mkdir(join(folder, ".run"));
  await writeFile(`${path}.0123456789ab.tmp`, good.slice(0, 20));
  const { key } = await appKeyFor(folder);
  assert.equal(await readFile(path, "utf8"), key.reveal());
});

test("no link is followed", async (t) => {
  const elsewhere = await appFolder(t, good);
  const asFile = await appFolder(t);
  await mkdir(join(asFile.folder, ".run"));
  await symlink(elsewhere.path, asFile.path);
  await assertNotKept(asFile, "ELOOP");
  const asFolder = await appFolder(t);
  await symlink(join(elsewhere.folder, ".run"), join(asFolder.folder, ".run"));
  await assertNotKept(asFolder, ".run is no ordinary folder");
  assert.deepEqual(await readdir(join(elsewhere.folder, ".run")), ["app-key"]);
  // The link itself is replaced, and what it leads to stays.
  const ignored = await appFolder(t, good);
  await symlink(elsewhere.path, join(ignored.folder, ".run/.gitignore"));
  assert.equal((await appKeyFor(ignored.folder)).key.reveal(), good);
  assert.equal(await readFile(join(ignored.folder, ".run/.gitignore"), "utf8"), "*\n");
  assert.equal(await readFile(elsewhere.path, "utf8"), good);
});

test("a key that cannot be kept is good for this process, and there is a warning", async (t) => {
  const readOnly = await appFolder(t);
  await chmod(readOnly.folder, 0o500);
  await assertNotKept(readOnly, "EACCES");
  await chmod(readOnly.folder, 0o700);
  const unreadable = await appFolder(t, good);
  await chmod(unreadable.path, 0);
  await assertNotKept(unreadable, "EACCES");
  const asFolder = await appFolder(t);
  await mkdir(asFolder.path, { recursive: true });
  await assertNotKept(asFolder, "it is no ordinary file");
  const asPipe = await appFolder(t);
  await mkdir(join(asPipe.folder, ".run"));
  await execute("mkfifo", [asPipe.path]);
  await assertNotKept(asPipe, "it is no ordinary file");
});

test("Git is offered nothing of .run, also if its .gitignore was another", async (t) => {
  for (const before of [undefined, "!app-key\n", "*\n!app-key\n"]) {
    const { folder } = await appFolder(t, "12345");
    const path = join(folder, ".run/.gitignore");
    if (before !== undefined) {
      await writeFile(path, before);
    }
    await appKeyFor(folder);
    assert.equal(await readFile(path, "utf8"), "*\n");
    await execute("git", ["init", "--quiet", folder]);
    const { stdout } = await execute("git", ["-C", folder, "status", "--porcelain", "--untracked-files=all"]);
    assert.equal(stdout, "");
  }
});

test("nothing shows the key", async (t) => {
  const { folder } = await appFolder(t, good);
  const kept = await appKeyFor(folder);
  for (const shown of [inspect(kept, { depth: 9, showHidden: true }), JSON.stringify(kept), `${kept.key}`]) {
    assert.doesNotMatch(shown, /abcdefghij/);
  }
});
