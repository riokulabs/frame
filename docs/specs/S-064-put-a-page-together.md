# S-064: Put a page together from parts

Status: accepted

Decisions used: DAT-10, CON-16 (Agreed); DAT-16, DAT-28 (Recommended); EXP-10 (Needs a test)

**The test of EXP-10 decides only which editor is used on the screen.** Nothing here waits for it.

## Purpose

The page of a sale has a large picture, some text, three products and a quote, in an order that Eva chooses.

A **component** is a form that the app developer describes once, with fields of its own, such as `quote` with `text` and `person`. A **block** is one filled-in
component in a list. **Formatted text** is text with headings, lists, links and marks such as bold, stored as a description of these and not as HTML.

In the examples, `page` has `content`, a list of blocks, and `intro`, a formatted text. Eva and Olga may change pages. What S-049 says about fields holds here too.

## Stories

### S-064.1: Describe the parts

As an app developer, I can say which parts a page may have, so that the website knows each of them.

Acceptance criteria:

- Given the components `hero`, `quote` and `products`, when `content` has the type `blocks` and names these three, then the schema is read, and the description of the
  app (S-043.1) holds each with its fields
- Given a field names a component that does not exist, or none, when the files are merged, then it fails with `schema.unknown_component` or
  `schema.missing_key`
- Given a component holds itself, also by way of another one, or components stand more than 5 deep in each other, when the files are merged, then it fails with
  `schema.component_too_deep`, which names the way there
- Given a field in a component has the type `number`, `state` or `secret`, is `unique`, or says what happens when its target is deleted, when it is read, then it fails with
  `schema.invalid_value`
- Given a plugin brings a component, when no field of the app names it, then nobody can use it

### S-064.2: Change one part

As a member, I can add, move, change or remove one part, so that I do not touch what others wrote.

Acceptance criteria:

- Given a page with five blocks, when Eva moves the fourth to the front and changes the text of another in one save, then both are done, or none if one
  fails. All blocks keep their IDs
- Given Eva and Olga opened version 7, and Olga saved the quote, when Eva saves the picture with version 7, then it fails with `data.version_conflict`, which names the
  block that changed, if she may read `content`. When she sends the same change with version 8, then both changes are there
- Given a change names a block that is no longer in this page, when it is saved, then it fails with `data.block_gone`, also if it never was. A new one with an ID that
  is there already gives `input.invalid`
- Given an existing page, when somebody sends the whole list instead of single changes, then it fails with `input.invalid`: that could remove what they never saw. A new
  page is sent with its whole list
- Given `intro` of an existing page, when Eva changes a word, then she sends that paragraph alone: each part at the top of a formatted text, and each block in it, has a permanent
  ID, and all that is said here about blocks holds for them. The whole text for an existing page fails with `input.invalid`
- Given a field holds one component, when Eva changes it, then she sends the fields of it that change, and the others stay. A list of blocks or a formatted text inside it changes by single
  steps too. Another component in its place is sent whole, and needs the version as well
- Given two blocks have mistakes, when she saves, then one error names both, each with its block and field, and repeats no value
- Given a block of a component that `content` does not name, when it is saved, then it fails with `input.invalid`
- Given Eva changed a page, when Olga reads its history, then it says which blocks were added, moved, changed or removed, with the old and new values. A link
  in them shows as in the page (S-064.4), and a block whose component is gone shows no values there either

### S-064.3: Let no program in

As a member, I can open any page, so that no text of somebody else harms me.

Acceptance criteria:

- Given a text with `<script>` in it, when it is saved and read, then these are eight characters of text, and nothing else
- Given a formatted text with a part or a mark that its field does not allow, or that nobody knows, when it is saved, then it fails with `input.invalid`, which
  names the place. Nothing is dropped in silence
- Given a link whose address begins with anything but `https:`, `http:`, `mailto:` or `tel:`, such as `javascript:`, also in capitals or with a line break in it, when it is
  saved, then it fails in the same way
- Given an agent, an import or a plugin saves the text, when it holds any of this, then the same happens

### S-064.4: Show nothing hidden through a link

As a member, I can link to a product in a page, so that readers find it, if they may.

Acceptance criteria:

- Given a block or a text links to a product, when a reader who may not see the product reads the page, then the link says only that its target is not
  available. The same comes for a deleted product, and nothing tells the two apart
- Given Eva may not read a product, when she adds a link to it, then it fails as in S-025, like one that does not exist. A link that was there before, and that she does
  not touch, does not stop her from saving
- Given a product is linked in a page, when somebody deletes it, then that succeeds, and the page keeps its version. If the product comes back, the link works again
- Given a link leads to a page that is only a draft, when a reader follows it, then the same holds as for a hidden one
- Given Ana may read a product, when she asks which pages link to it, then she gets those of which she may read the field, and the number of these alone
- Given a file in a block, when somebody fetches it, then the rules for `content` decide (S-058.3)

### S-064.5: Change the form, keep the pages

As an app developer, I can change a component, so that old pages still open.

Acceptance criteria:

- Given a release adds a field to `quote`, or renames one, when it runs, then every old page can be read and saved. A required new field needs a default,
  and old quotes are read with that. So a field of a type without a default (S-020), such as a relation, can only be added as one that may be empty
- Given `person` changes from a text to a relation, when that release runs after the yes below, then an old quote is read without a `person` and with a mark that its value did not fit. No value of
  the old type is ever given out for the new one. The quote can be moved as before. If `person` is required, the next change of this
  quote has to send one
- Given a release removes a field, changes its type, or takes away `quote`, when I plan it, then the plan says in how many pages it stands, as far as the database was asked, and
  finishing needs a yes (S-023.3)
- Given a page has a block whose component is gone, such as that of a removed plugin, when it is read, then the block is there with its ID and the name of its
  component, and without its values. It can be moved and removed, and not changed. Other blocks work as before
- Given the component comes back, when the page is read, then the block has its values again
- Given an old version of a page is restored, when its quote had another form then, then it comes back in the form of today, and what no longer fits is named

### S-064.6: Find pages by a part

As a member, I can look for pages with a certain value in a part, so that I find all with an old price.

Acceptance criteria:

- Given the schema says that `person` in `quote` can be looked for, when Eva asks for pages in which some quote has the person `Mia`, then she gets exactly those, as in
  S-050
- Given a field for which it does not say so, when she asks for it, then it fails with `input.invalid`
- Given a release allows looking for one more field, when it is not ready for all old pages, then asking for it fails with `data.index_building`: no list is short in silence
- Given `content` itself, when somebody sorts or groups by it or by a field in it, then it fails with `input.invalid`

## Limits

- **A component** stands in a file of its own in the schema, with an ID, a name and fields, by the rules that S-020 has for a collection. Its ID begins with
  `cmp_`. One of a plugin has the key of the plugin and a dot before its name.
- **One field** holds at most 500 blocks, those inside others included, and 1 MB. Formatted text has at most 12 levels. One change has at most 200 steps. More fails with `input.invalid`, which names
  the limit. These are starting values.
- **At most 20 fields** of a collection inside components can be looked for, and 100 values of each in one page.
- **Rights and `personal`** hold for the whole field. A block has no rights of its own. Whoever may read `content` reads the words of a link too, also when
  its target is hidden: these are words of the page.
- **Languages and drafts:** a field is the same in all languages or has a value for each (S-044). Blocks in German and in English are two lists. A draft has its own.
- **Removing values for good** (S-049.5) also removes them from what can be looked for.
- **A link inside a text or block** never keeps its target from being deleted. Whoever needs that uses a relation of the page.
- **If several errors apply,** the order of S-049 holds.

## Both databases

The same results. The limit on levels is the lower one of both.

## Not included

- The editor, and what it does with pasted text. They come with First apps.
- Turning formatted text into a web page: the description says what each part means.
- Values without a described form, files that many records share, and finding words in texts.
- Comments on a block, and two people typing in the same text at once.
- Fields that a plugin adds to a component of the app.

## Open questions

None.
