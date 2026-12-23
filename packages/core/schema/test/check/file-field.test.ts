import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, customer, onlyMessage, problemsIn } from "../support/schema-folders.ts";

const [invalid, unknown, missing] = ["schema.invalid_value", "schema.unknown_key", "schema.missing_key"];
const kinds = [
  ...["jpg", "png", "gif", "webp", "avif", "svg", "pdf", "txt", "csv", "html", "docx", "xlsx", "pptx", "odt", "ods"],
  ...["zip", "mp3", "mp4", "eml"],
];
const small = { name: "small", width: 200, height: 100 };

const fileWith = (settings: object) =>
  JSON.stringify({ ...customer, fields: [{ id: "fld_a", name: "a", type: "file", kinds: ["jpg"], ...settings }] });
/** The problems of the field, without the one that every field for files has: that it is not possible yet. */
async function checkText(text: string) {
  const all = (await problemsIn({ "schema/a.json": text })).map(([code, ...where]) => [
    code,
    ...where.map((at) => at[1]?.replace(/^fields\[0\]\.?/, "")),
  ]);
  const others = all.filter(([, place]) => place !== "type");
  assert.equal(all.length, others.length + 1, "the type is refused, once");
  return others;
}
const check = (settings: object) => checkText(fileWith(settings));
const messageOf = async (settings: object) =>
  onlyMessage(await readSchema(appWith({ "schema/a.json": fileWith(settings) }))) ?? "";

/** Each case with the places of its problems, all of them wrong values. */
async function checkCases(cases: [settings: object, ...places: string[]][]) {
  for (const [settings, ...places] of cases) {
    assert.deepEqual(
      await check(settings),
      places.map((place) => [invalid, place]),
      JSON.stringify(settings).slice(0, 200),
    );
  }
}

test("RFC 13 rules 79 and 89: a right field for files is refused only because it is 'not yet' possible", async () => {
  const most = { kinds: ["jpg", "png"], maxSize: 20, sizes: [small], public: true, required: true, personal: false };
  assert.deepEqual(await check(most), []);
  assert.match(await messageOf(most), /^"file" is not yet a type that a file can describe\. .*"string".*"state"\.$/);
  assert.doesNotMatch(await messageOf(most), /types: .*"file"/);
  assert.deepEqual(await check({ many: true }), []);
  assert.deepEqual(await check({ many: true, required: false }), []);
  assert.deepEqual(await check({ many: false, required: true }), []);
  assert.deepEqual(await check({ many: false, public: false, required: false }), []);
});

test("S-058.1 a field for several files cannot be required, as a relation to several records", async () => {
  await checkCases([
    [{ many: true, required: true }, "required"],
    [{ many: "true", required: true }, "many"],
    [{ many: true, required: "true" }, "required"],
  ]);
});

test("RFC 13 rule 79: a field for files has no other settings", async () => {
  for (const key of ["default", "unique", "max", "target", "onDelete"]) {
    assert.deepEqual(await check({ [key]: true }), [[unknown, key]], key);
  }
  assert.deepEqual(await check({ maxsize: 1 }), [[unknown, '["maxsize"]']]);
  await checkCases([
    [{ many: "true" }, "many"],
    [{ public: 1 }, "public"],
    [{ required: null }, "required"],
  ]);
});

test("S-058.1 the kinds are some of those that the framework knows, each once", async () => {
  assert.deepEqual(await check({ kinds }), []);
  assert.deepEqual(await check({ kinds: undefined }), [[missing, ""]]);
  await checkCases([
    [{ kinds: [] }, "kinds"],
    [{ kinds: "jpg" }, "kinds"],
    [
      { kinds: ["jpg", "exe", "*", "JPG", 1, "constructor"] },
      "kinds[1]",
      "kinds[2]",
      "kinds[3]",
      "kinds[4]",
      "kinds[5]",
    ],
  ]);
  assert.deepEqual(await check({ kinds: ["jpg", "exe", "jpg", "exe"] }), [
    [invalid, "kinds[0]", "kinds[2]"],
    [invalid, "kinds[1]", "kinds[3]"],
  ]);
  const list = kinds.map((kind) => `"${kind}"`).join(", ");
  for (const wrong of [["exe"], [], undefined]) {
    assert.ok((await messageOf({ kinds: wrong })).includes(list), JSON.stringify(wrong));
  }
});

test("RFC 13 rule 81: a file has 1 to 5,000 MB at most", async () => {
  await checkCases([[{ maxSize: 1 }], [{ maxSize: 5000 }]]);
  await checkCases([0, 5001, 1.5, -1, "20", null].map((maxSize) => [{ maxSize }, "maxSize"]));
});

test("RFC 13 rule 82: a field has 1 to 20 sizes, each with a name, a width and a height", async () => {
  const sizes = (count: number) => Array.from({ length: count }, (_, index) => ({ ...small, name: `s${index}` }));
  await checkCases([
    [{ sizes: sizes(1) }],
    [{ sizes: sizes(20) }],
    [{ sizes: sizes(21) }, "sizes"],
    [{ sizes: [] }, "sizes"],
    [{ sizes: small }, "sizes"],
    [{ sizes: [small, "small", null, []] }, "sizes[1]", "sizes[2]", "sizes[3]"],
  ]);
  for (const key of ["width", "height"]) {
    await checkCases([1, 10_000].map((value) => [{ sizes: [{ ...small, [key]: value }] }]));
    await checkCases(
      [0, 10_001, 1.5, "9", null].map((value) => [{ sizes: [{ ...small, [key]: value }] }, `sizes[0].${key}`]),
    );
    assert.deepEqual(await check({ sizes: [{ ...small, [key]: undefined }] }), [[missing, "sizes[0]"]]);
  }
  assert.deepEqual(await check({ sizes: [{ ...small, fit: "cover" }] }), [[unknown, 'sizes[0]["fit"]']]);
});

test("RFC 13 rule 82: the name of a size is one that a field could have, and none comes twice", async () => {
  await checkCases([
    [{ sizes: [{ ...small, name: "Small" }] }, "sizes[0].name"],
    [{ sizes: [{ ...small, name: "a b" }] }, "sizes[0].name"],
    [
      {
        sizes: [
          { ...small, name: 1 },
          { ...small, name: 1 },
        ],
      },
      "sizes[0].name",
      "sizes[1].name",
    ],
  ]);
  assert.deepEqual(await check({ sizes: [{ width: 1, height: 1 }] }), [[missing, "sizes[0]"]]);
  assert.deepEqual(await check({ sizes: [small, { ...small, name: "large" }, { ...small, width: 9 }] }), [
    [invalid, "sizes[0].name", "sizes[2].name"],
  ]);
  const reserved = { ...small, name: "version" };
  assert.deepEqual(await check({ sizes: [reserved, reserved] }), [
    ["schema.reserved_name", "sizes[0].name"],
    ["schema.reserved_name", "sizes[1].name"],
  ]);
});

test("RFC 13 rules 83 and 84: sizes need a picture, and what is public only pictures with sizes", async () => {
  const sizes = [small];
  await checkCases([
    ...["jpg", "png", "gif", "webp", "avif"].map((kind): [object] => [{ kinds: [kind], sizes, public: true }]),
    [{ kinds: ["svg"], sizes }, "sizes"],
    [{ kinds: ["pdf", "svg"], sizes }, "sizes"],
    [{ kinds: ["svg", "jpg"], sizes }],
    [{ public: true }, "public"],
    [{ kinds: ["jpg", "svg"], sizes, public: true }, "public"],
    [{ kinds: ["svg"], public: true }, "public"],
    [{ kinds: ["svg"], sizes, public: true }, "sizes", "public"],
  ]);
});

test("RFC 13 rule 15: from kinds or sizes that are wrong by themselves, nothing else follows", async () => {
  const wrongSize = { ...small, width: 0 };
  await checkCases([
    [{ kinds: ["exe"], sizes: [small], public: true }, "kinds[0]"],
    [{ kinds: ["svg", "exe"], sizes: [small], public: true }, "kinds[1]"],
    [{ kinds: [], sizes: [small], public: true }, "kinds"],
    [{ sizes: [], public: true }, "sizes"],
    [{ kinds: ["svg"], sizes: [] }, "sizes"],
    [{ kinds: ["svg"], sizes: [wrongSize] }, "sizes[0].width"],
    [{ kinds: ["svg"], sizes: ["small"] }, "sizes[0]"],
    [{ kinds: ["svg"], sizes: [{ ...small, name: "A" }] }, "sizes[0].name"],
    // These have nothing to do with each other.
    [{ kinds: ["exe"], public: true }, "kinds[0]", "public"],
  ]);
  assert.deepEqual(await check({ kinds: ["svg"], sizes: [{ name: "a", width: 1 }] }), [[missing, "sizes[0]"]]);
  assert.deepEqual(await check({ kinds: ["svg"], sizes: [{ ...small, fit: 1 }] }), [[unknown, 'sizes[0]["fit"]']]);
  assert.deepEqual(await check({ kinds: ["svg"], sizes: [small, small] }), [
    [invalid, "sizes[0].name", "sizes[1].name"],
  ]);
  const twice = (settings: object, part: string) => checkText(fileWith(settings).replace(part, `${part},${part}`));
  const settings = { kinds: ["svg"], sizes: [small], public: true };
  assert.deepEqual(await twice(settings, '"kinds":["svg"]'), [["schema.duplicate_key", "kinds"]]);
  assert.deepEqual(await twice({ ...settings, public: false }, '"width":200'), [
    ["schema.duplicate_key", "sizes[0].width"],
  ]);
  assert.deepEqual(await twice({ public: true, sizes: [small] }, `"sizes":[${JSON.stringify(small)}]`), [
    ["schema.duplicate_key", "sizes"],
  ]);
});
