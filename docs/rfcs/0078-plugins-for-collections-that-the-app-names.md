# RFC 78: Plugins for collections that the app names

Status: accepted

Stories: S-073. The criteria for the rest come with the specs of the same change

Decisions used: DAT-46, EVO-15, FND-04, FND-20 (Recommended)

Decisions added or changed: none

## Summary

A plugin for drafts, translations or reviews works for collections that its author has never seen. Its author writes a **stand-in**, such as `@pages`, where the name of a collection stands. The app says which collections that are, and what the plugin may do there. The framework puts the real names in before anything else is checked. So every later step, from the migration to the rights, sees only real names.

How a row of a plugin belongs to a record of such a collection, as a draft belongs to its page, is a design of its own (RFC 80).

## Example

The plugin `review` notes when somebody has looked at a page, and forgets it when the text changes. It also has a collection of its own, `review.visit`. In its manifest:

```json
"worksOn": {
  "pages": { "title": "What gets reviewed", "asks": ["fields"] },
  "texts": { "title": "What a reviewer has to look at again", "types": ["string", "text"], "asks": ["read", "hooks"] }
},
"runsAs": { "role": "review.system", "grants": [
    { "right": "@pages.read", "fields": ["review_checkedAt"] },
    { "right": "@pages.update", "fields": ["review_checkedAt"] },
    "@texts.read"
  ] },
"extends": { "@pages": ["checkedAt"] }
```

`schema/pages.json` has `"extends": "@pages"` and the field `checkedAt`. Its code:

```ts
export const check = route("POST /reviews/:page", {
  params: { page: id("@pages") },
  action: "review.visit.check",
  writes: ["@pages.review_checkedAt"],
  handle: ({ params: { page }, data, now }) => data[page.in].update(page.id, { review_checkedAt: now }),
});

export const again = defineHook("review.again", {
  on: "@texts",
  at: "change",
  writes: ["@pages.review_checkedAt"],
  async run({ data }, { on, id, after }) {
    if (after) await data[on.collection].update(id, { review_checkedAt: null }); // Without `after`, the page is being deleted.
  },
});
```

The app, in `app.config.json`:

```json
"worksOn": {
  "@example/review": {
    "pages": { "in": ["page", "post"], "may": ["fields"] },
    "texts": { "in": ["page.title", "page.body", "post.body"], "may": ["read", "hooks"] }
  }
}
```

Without these lines, the app does not start, and the error shows them, ready to copy but for the names, with what they mean:

```text
@example/review needs your yes: worksOn["@example/review"].pages is missing.
What gets reviewed: name your collections under "in". Under "may" stands what the plugin then does there:
  fields  it adds the field checkedAt, reads it and changes it
```

In NestJS, such a module takes the entities when it is imported, as in `ReviewModule.forFeature([Page, Post])`. Its columns, rights and migrations are the work of the app, and nothing says what the module does with them.

## Rules

### What the plugin says

1. A manifest may have `worksOn`, an object with 1 to 10 names. A name is like that of a setting (RFC 10 rule 4). Each has `title`, a text of 1 to 200 characters, and `asks` (rule 5). It may have `types`.
2. `@<name>` stands in for collections. With `types`, a list of types of fields, it stands in for fields. No name of a collection, a field or an event begins with `@`.
3. A stand-in may stand in these places, in code, in a schema file, and wherever the manifest repeats them. Anywhere else, it is a wrong name.

   | Place                                                                              | For collections            | For fields                        |
   | ---------------------------------------------------------------------------------- | -------------------------- | --------------------------------- |
   | `right` of a grant in `runsAs`                                                     | `@pages.read`              | `@texts.read`: these fields alone |
   | `writes`                                                                           | `@pages`, `@pages.<field>` | `@texts`                          |
   | `on` of a change hook                                                              | `@pages.<field>`           | `@texts`                          |
   | `on` and `follows` for events: `created`, `updated`, `deleted`, `restored`, `gone` | `@pages.updated`           |                                   |
   | `extends`                                                                          | `@pages`                   |                                   |
   | An input: `id()` and `named()` (rules 21 and 22)                                   | `id("@pages")`             | `named("@texts")`                 |

4. `<field>` there, and `fields` of a grant, can only be a field that the plugin itself adds. It knows no others. Such a grant has no `where` and no `check`.
5. `asks` says what the plugin does with the stand-in. The list has to be exact: a word that is missing and one that is not used give `plugin.manifest_mismatch`.

   | Word                         | What the plugin does                                                                       |
   | ---------------------------- | ------------------------------------------------------------------------------------------ |
   | `fields`                     | It adds fields (`extends`), and reads and changes these                                    |
   | `read`                       | It reads what the app itself wrote: a grant without `fields`, or one for fields of the app |
   | `create`, `update`, `delete` | A grant for it, or an entry in `writes`, for more than its own fields                      |
   | `listen`                     | It hears events                                                                            |
   | `hooks`                      | It has a change hook                                                                       |

   So a plugin that goes from its own field to whole records needs another word, and with it another yes of the app.

### What the app says

6. `worksOn` in `app.config.json` has for each package and each of its stand-ins `in`, a list of 1 to 100 names, none twice, and `may`, a list of words of rule 5. Another form, or a stand-in that the plugin does not have, gives `app.invalid_config`.
7. **`may` is the yes of the app, and whoever writes it writes down each word.** If the plugin asks for more, the app does not start: `access.needs_yes`. That holds for an update of the plugin too, whatever the lock file says. A word that the plugin does not ask for gives a warning.
8. With this yes, `mayUse`, `mayWrite` and `mayHear` need no entry for what comes from the stand-in. For everything else they do.
9. If the app has no line for a stand-in, it does not start: `plugin.names_missing`. The error shows the line, and says for each word what it means.
10. For `hooks`, the error of rule 7 or 9 says that the plugin gets the old and the new value, and can stop a change. For `listen`, that it hears which records changed and when. If the plugin reads whole records, it says it as it is: "it reads every field of these collections, also prices and what is personal". It never depends on whether a field is marked.
11. `worksOn` is read from this file alone, never from the environment: tables follow from it, and they have to be the same on each server.
12. A collection is one of the app or of another enabled plugin. One that is not there gives `schema.unknown_collection`. One of the plugin itself, of `core` or with the scope `global` gives `plugin.cannot_work_on`. So does a field of another type.
13. What a place does not allow stays refused after the names are put in, such as `extends` for a closed collection. The error names the collection, the plugin and the stand-in.

### How the names are put in

14. `putNamesIn` in `kernel` does it for manifests and schema files before the step `schema`, and for definitions in code before the step `actions`. It takes plain data and gives plain data. After it, every name is a real one. Each entry that came from a stand-in keeps a mark, `through`, with the name of the stand-in: the errors of rule 13 and rule 18 need it, and nothing else looks at it.
15. An entry with a stand-in becomes one entry for each name, in the order of the names with `<`. One that is there twice after that counts once.
16. An added field gets an ID of its own in each collection: that in the file, `_`, and the first 16 hexadecimal digits, in small letters, of the SHA-256 of the owner, a line break (`\n`) and the ID of the collection, in UTF-8. That is so with one name too, so nothing changes for the first one when a second is added. So the ID in the file has at most 47 characters. A longer one gives `schema.invalid_value`.
17. A change hook hears under `on` which field it was, as `{ collection, field }`. If several change in one round, it runs once for each.

### In code

18. **Through a plugin, a person creates, changes and deletes only what they may themselves.** For what came from a stand-in, the right to the action or the route does not take the place of their own right to create, change or delete this record (RFC 23 rule 6). That right counts whole: with its fields, and with its condition before and after, such as "pages of my own team". So a draft with a price is refused to somebody who may only change the title.
19. The one exception is a change of nothing but fields that the plugin itself added. There, the right to the action is enough.
20. In code that runs with a role alone, such as a job, nobody is there to be asked. The plugin has to ask for whoever promised it (RFC 79).
21. `id("@pages")` takes the ID alone. The framework finds the collection in `sys_record`, and the code gets `{ in, id }`. An ID of a collection that is not named, a hidden one, one in the trash and an unknown one give the same `data.not_found`.
22. `named("@pages")` takes the name of a collection, and for the catalog it is an `enum` with the names. An action has the rights of its caller alone (RFC 23 rule 2), who may read more than the app gave to the plugin. So a name from outside comes in by `named` or `id`, and never as a text.
23. `worksOn` in the object that code of a plugin gets has the names, such as `worksOn.pages`, a frozen list of texts. `data[name]` works with them as RFC 46 rule 4 says.

### When the names change

24. A name that is added is a migration like any added field.
25. One that is taken out is treated as if the plugin were disabled for it: its fields are hidden with their values (RFC 49 rules 22 to 24), and hooks and events stop. If it is named again, the values are back.
26. A plugin that wrote the name of a collection and now writes a stand-in has another field for the framework, by rule 16. Its author says in the release what becomes of the old values.

## Tables and types

No table changes. In `contracts`:

```ts
export type Ask = "read" | "create" | "update" | "delete" | "listen" | "hooks" | "fields";
export interface StandIn {
  readonly title: string;
  readonly asks: readonly Ask[];
  /** Absent: it stands in for collections. */
  readonly types?: readonly FieldType[];
}
// PluginManifest: readonly worksOn?: Readonly<Record<string, StandIn>>;
export interface Named {
  readonly in: readonly string[];
  readonly may: readonly Ask[];
}
// AppConfig: worksOn?: Readonly<Record<string, Readonly<Record<string, Named>>>>;
```

## Errors

| Code                    | When    | What to do                                                    |
| ----------------------- | ------- | ------------------------------------------------------------- |
| `plugin.names_missing`  | Rule 9  | Write the line that the text shows, with your collections     |
| `access.needs_yes`      | Rule 7  | Read what the plugin wants to do now, and add the word or not |
| `plugin.cannot_work_on` | Rule 12 | Take the name out. The text says why this one is not possible |

All others come from the RFC of their step. Each names the stand-in too, because the real name stands nowhere in the plugin.

## Security and tenancy

- **The app decides, in a file that a review sees,** which collections and what for. No plugin can name one for itself.
- **What a person may do does not change.** The plugin gets rights for its role. Through it, a person creates, changes and deletes only what they may themselves (rule 18).
- **What people see of it** is up to the plugin. One that reads with its role and shows values to a person has to ask whether they may see them (RFC 79).
- **Workspaces** stay apart as always: `sys_record` is asked with the workspace of the request.

## What we did not choose, and why

| Alternative                                   | Why not                                                                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| An ordinary setting of the plugin             | It can come from the environment. Then two servers of one app could have different tables                                                       |
| Only the names in the app, and no `may`       | Shorter. But then somebody agrees before they have read to what, and an update could ask for more unseen                                        |
| A mark in the schema file, `"drafts": true`   | Short to write. But each plugin would bring keys of its own into the files of the app, and a wrong key could not be told from an unknown plugin |
| A function in code, as `forFeature` in NestJS | The model would only be known after code has run. A migration and the lock file read no code                                                    |
| A table for each named collection             | Lists could be sorted by a translated title. It only adds, so it can come later                                                                 |

## How to test it

- The example on both databases, with one collection and then with a second one: the values of the first are still there.
- **(S)** Ana may change only the title, and only of the pages of her team. Through a plugin that saves and deletes what she names, she sends a price, a title for a page of another team, a new page, and a page to delete: each is refused, by a route and by an action.
- **(S)** Somebody who may read `salary` sends its name and one of its IDs to a plugin that was given `page`: refused, by `named` and by `id`, with the same answer as for one that is not there.
- **(S)** A new version of the plugin deletes pages: the app does not start, also after it was locked again.
- A name taken out and named again: the values are there.
