# RFC 78: Plugins for collections that the app names

Status: accepted

Stories: S-068.1 (its third criterion), S-073. The criteria for the rest come with the specs of the same change

Decisions used: DAT-46, EVO-15, FND-04, FND-20 (Recommended)

Decisions added or changed: none

## Summary

A plugin for drafts, translations or comments works for collections that its author has never seen. Its author writes a **stand-in**, such as `@pages`, where the name of a collection stands. The app says once which collections that are. The framework puts their names in before anything else is checked. So every later step, from the migration to the rights, sees only real names, and needs nothing new.

## Example

The plugin `drafts` in its manifest:

```json
"worksOn": { "pages": { "title": "What can have a draft" } },
"runsAs": { "role": "drafts.system", "grants": ["drafts.draft.read", "@pages.read", "@pages.update"] },
```

In `schema/draft.json`, and in its code:

```json
{ "id": "fld_dr_page", "name": "page", "type": "relation", "target": "@pages", "onDelete": "cascade", "required": true }
```

```ts
export const publish = route("POST /drafts/:draft/publish", {
  params: { draft: id("drafts.draft") },
  writes: ["@pages", "drafts.draft"],
  handle: async ({ params, data }) => {
    const { page, values, base } = await data.drafts.draft.get(params.draft);
    await data[page.in].update(page.id, values, { version: base });
    await data.drafts.draft.delete(params.draft);
  },
});
```

The app, in `app.config.json`:

```json
"worksOn": { "@example/drafts": { "pages": ["page", "post"] } }
```

`frame check` says what the app has agreed to by that:

```text
@example/drafts works on page and post. There it reads and updates records.
```

If somebody deletes a page, its draft goes into the trash with it, comes back with it, and is gone for good with it.

In NestJS, such a module takes the entities when it is imported, as in `DraftsModule.forFeature([Page, Post])`. Its tables, rights and migrations are the work of the app.

## Rules

### What the plugin says

1. A manifest may have `worksOn`, an object with 1 to 10 names. A name is like that of a setting (RFC 10 rule 4). Each has `title`, a text of 1 to 200 characters that says what it is for, and may have `fields` (rule 3).
2. `@<name>` stands in for collections. No name of a collection, a field or an event begins with `@`.
3. With `fields`, a list of types such as `["string", "text"]`, it stands in for fields of these types.
4. A stand-in may stand in these places, and nowhere else:

   | Place                                                 | For collections  | For fields                                              |
   | ----------------------------------------------------- | ---------------- | ------------------------------------------------------- |
   | `right` of a grant in `runsAs`                        | `@pages.read`    | `@texts.read`: these fields alone, in their collections |
   | `writes` of an action, a route, a hook or a job       | `@pages`         | `@texts`                                                |
   | `on` of a change hook                                 |                  | `@texts`                                                |
   | `on` for events, with one of the four words or `gone` | `@pages.updated` |                                                         |
   | `target` of a relation, `extends` in a schema file    | `@pages`         |                                                         |
   | `id()` in an input                                    | `id("@pages")`   |                                                         |

5. A grant with a stand-in has no `where`, `check` or `fields`: its author does not know the fields.
6. One that the manifest does not name, or that stands elsewhere, gives `plugin.invalid_manifest`, or in code the error for a wrong name in this place.

### What the app says

7. `worksOn` in `app.config.json` has for each package and each of its stand-ins a list of 1 to 100 names, none twice: collections, or fields such as `page.title`. Another form, or a stand-in that the plugin does not have, gives `app.invalid_config`.
8. It is read from this file alone, and never from the environment: tables follow from it, and they have to be the same on each server.
9. If an enabled plugin has a stand-in for which the app names nothing, the app does not start: `plugin.names_missing`. It shows the `title`, and the line to write.
10. A collection is one of the app or of another enabled plugin. One that is not there gives `schema.unknown_collection`. One of the plugin itself, of `core`, or with the scope `global` gives `plugin.cannot_work_on`. So does a field of another type.
11. What a place does not allow stays refused after the names are put in, such as `extends` for a closed collection. The error names the collection, the plugin and the stand-in.
12. **To name a collection is the yes of the app** to everything that the manifest asks for with this stand-in. `mayUse` and `mayWrite` need no entry for it. For everything else they do.
13. `frame check` says for each plugin in one sentence which collections it works on, and what it does there.
14. What a plugin asks for stands in the lock file, as its whole manifest does. So an update that asks for more stops the start until somebody has looked at the difference and locked the app again.

### How the names are put in

15. `putNamesIn` in `kernel` does it for manifests and schema files, before the step `schema`, and for definitions in code before the step `actions`. It takes plain data and gives plain data.
16. After it, no stand-in is left. The model, the catalog, the access rules, migrations, the history and the description over REST have real names only.
17. An entry with a stand-in becomes one entry for each name, in the order of the names with `<`. One that is there twice after that counts once.
18. A `target` becomes the list of the collections. With one name, it is stored like an ordinary relation. With several, it is a link to any record (S-068.1), which gets a design of its own. Until that is built, a second name gives `schema.invalid_target`.
19. A field that is added to several collections gets an ID of its own in each: that in the file, a dot, and the owner and the ID of the collection. So its values and its history are apart.
20. A hook for several fields keeps its one ID. If several of these fields change in one round, it runs once for each.

### In code

21. `worksOn` in the object that code of a plugin gets has the names, such as `worksOn.pages`, a frozen list of texts.
22. `data[name]` works with such a name as RFC 46 rule 4 says. The rights are the only border: a name that the app has not given is refused, because the role of the plugin has no grant for it.
23. `id("@pages")` takes the ID alone. The framework finds the collection in `sys_record`. The code gets `{ in, id }`, where `in` is the name of the collection.
24. An ID of another collection, a hidden one and an unknown one give the same `data.not_found`.

25. The value of such a relation is always `{ in, id }`, in code and over REST, for reading and for saving, also with one name. So nothing changes for the code and for other programs when the app names a second collection.

### Rows that belong to a record

26. Rows of a plugin can go along with a record by `cascade`. Whoever deletes the record needs no right to them, because they belong to a plugin (RFC 25 rule 11). So people can delete a page as before once the plugin is there.
27. The rows then follow the record into the trash, back, and out of it for good. The plugin needs no `gone` for them, and no right to read all of the collection (RFC 43).

### When the names change

28. A collection that is added is a migration like any new relation or added field.
29. One that is taken out is treated as if the plugin were disabled for it: its added fields are hidden (RFC 49 rules 22 to 24), and hooks and events stop.
30. If rows of the plugin still belong to records of a collection that is taken out, the migration would lose them. The plan says so, and needs a yes (RFC 18).
31. A plugin that wrote the name of a collection and now writes a stand-in has another field for the framework. Its author says in the release what becomes of the old values.

## Tables and types

No table changes. In `contracts`:

```ts
export interface StandIn {
  readonly title: string;
  /** Absent: it stands in for collections. */
  readonly fields?: readonly FieldType[];
}
// PluginManifest: readonly worksOn?: Readonly<Record<string, StandIn>>;
// AppConfig: worksOn?: Record<string, Readonly<Record<string, readonly string[]>>>;

/** What id("@pages") and a relation to "@pages" give. */
export interface AnyRecord {
  readonly in: string;
  readonly id: string;
}
```

## Errors

| Code                    | When    | What to do                                                    |
| ----------------------- | ------- | ------------------------------------------------------------- |
| `plugin.names_missing`  | Rule 9  | Write the line that the text shows, with your collections     |
| `plugin.cannot_work_on` | Rule 10 | Take the name out. The text says why this one is not possible |

All others come from the RFC of their step. Each names the stand-in too, because the real name stands nowhere in the plugin.

## Security and tenancy

- **The app decides, in a file that a review sees.** A plugin cannot name a collection for itself, and not at run time.
- **A plugin gets the right for its role, and nobody else gets one.** What a person may do with a page does not change. A plugin that shows values of a page to people has to ask whether they may see them.
- **A plugin that reads `@pages` can read every field of the owner there,** also a price. `frame check` says so when a named collection has fields that are marked as personal.
- **Workspaces** stay apart as always: `sys_record` is asked with the workspace of the request.
- **Two at the same time:** a draft is made while its page is deleted. That is the case of every relation (RFC 25), and has the same answer.

## What we did not choose, and why

| Alternative                                   | Why not                                                                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| An ordinary setting of the plugin             | It can come from the environment. Then two servers of one app could have different tables                                                       |
| A mark in the schema file, `"drafts": true`   | Short to write. But each plugin would bring keys of its own into the files of the app, and a wrong key could not be told from an unknown plugin |
| A function in code, as `forFeature` in NestJS | The model would only be known after code has run. A migration and the lock file read no code                                                    |
| The yes a second time, in `mayWrite`          | Two places for one decision. The second would be copied without reading                                                                         |
| A table for each named collection             | Lists could be sorted by a translated title. It only adds, so it can come later                                                                 |

## How to test it

- The example with one collection, on both databases: draft, publish, delete the page, restore it, and let it leave the trash.
- **(S)** A plugin asks for a collection that the app has not named: refused, by `data` and by `id("@pages")`, with the same answer as for an unknown ID.
- **(S)** An update of the plugin asks for `@pages.delete` too: the app does not start before it is locked again.
- A field added to two collections, one of them taken out and named again: the values are there, each in its own collection.
- The model with stand-ins is equal to that of a plugin that writes the same names by hand, but for the IDs of rule 19.
