# S-070: Keep data with a form of its own

Status: accepted

Decisions used: DAT-10 (Agreed); DAT-16 (Recommended)

## Purpose

The payment service answers with an amount, a state and a list of steps. The app keeps that beside the order, as one value with parts, checks it, and can look for some of
the parts.

A field of the type `json` holds such a value. Its **form** is written in the schema file: which parts there are, and of which type. In the examples, `order` has the field
`payment`, with `status`, `amount` and `steps`, a list whose entries have `name` and `at`. What S-020, S-049 and S-050 say about fields holds here too.

## Stories

### S-070.1: Say which parts there are

As an app developer, I can describe the parts of a value, so that my code can rely on them.

Acceptance criteria:

- Given the form of `payment`, when the schema is read, then the description of the app (S-043.1), the types for code and the input of `order.update` hold each part with its type
- Given a `json` field without a form, when it is read, then it fails with `schema.missing_key`. Who really wants no check says so with the part type `any`
- Given a form has a part of a type that is not allowed, two parts of one name, or more than 10 levels, when it is read, then it fails with `schema.invalid_value`, which names the
  place

### S-070.2: Refuse what does not fit

As an app developer, I can trust what is stored, so that no page breaks months later.

Acceptance criteria:

- Given `amount` is the text `"abc"`, a required part is missing, or a part has a name that the form does not know, when it is saved, then it fails with `input.invalid`, which names the
  place of each mistake, such as `payment.steps[2].at`, and no value
- Given the form says that unknown parts are let through, when the service sends `fee`, which nobody described, then the value is saved with it, and the answer names `fee` as not
  described, with at most 20 such names, shown as S-011 says for foreign text. Without that word in the form, it is refused. Nothing is dropped in silence
- Given `any`, when a value is saved there, then it comes back the same: texts, numbers, true, false, null, lists and objects. Only the order of the names in an object may differ. A part named
  `__proto__` is a part like any other, and changes nothing else
- Given a value with the same name twice in one object, a zero character, or a number that would come back as another one, such as `9007199254740993` or
  `0.12345678901234567890`, when it is saved, then it fails with `input.invalid`. `0.1` and `12.3` come back as they are, and are saved
- Given a value above a limit, when it is sent, then it fails with `input.invalid`, which names the limit, before anything of it is saved
- Given an action, an import, a plugin or an agent saves it, when it does not fit, then the same happens

### S-070.3: Change it without losing the work of others

As a member, I can change such a value, so that nothing of others is lost without a word.

Acceptance criteria:

- Given Ana saves `payment`, when she does, then the whole value is replaced, and she needs the version, as for every field (S-049.1)
- Given Tom changed any part since, when she saves with the old version, then it fails with `data.version_conflict`
- Given a request over REST changes `payment`, when it holds only some parts, then the rest is not kept: the value is what was sent. The description of the API says so
- Given the value is the same but for the order of names in an object, when it is saved, then nothing has changed, and the history has no new entry
- Given it changed, when Tom reads the history, then he sees the old and the new value, if he may read the field

### S-070.4: Look for a part

As a member, I can find orders by a part, so that I see every payment that failed.

Acceptance criteria:

- Given the form says that `status` and the `name` of a step can be looked for, when Ana asks for orders with a step `refund`, then she gets exactly those that she may read, the same on
  both databases
- Given she asks for a step with the name `refund` on one day, when both have to hold, then she can say that one and the same step has to fit both
- Given a part of which the form does not say so, or one inside `any`, when somebody looks for it, then it fails with `input.invalid`
- Given somebody may not read `payment`, when they look for a part of it, then it fails as for each field that they may not read (S-050)
- Given a release allows looking for one more part, when old orders are not ready yet, then looking for it fails with `data.index_building`

### S-070.5: Change the form later

As an app developer, I can change the form, so that the app can grow without losing old values.

Acceptance criteria:

- Given a release adds a part that is not required, or one with a default, when it runs, then every old order can be read and saved. A required part that an old
  value lacks is read with its default, and stored with the next save of the field. An optional one without a default is not there
- Given a release makes a part required without a default, removes one, or changes its type, when I plan it, then the plan says how many values do not fit, as far as the
  database was asked, and it is not finished without a yes (S-023.3)
- Given an old value does not fit the new form after that yes, when it is read, then it comes as it is stored, with a mark that it does not fit. Whoever changes the field has to send one
  that fits. Other fields of the order can be changed as before
- Given an old version of an order is restored, when its value does not fit any more, then the same holds, and the answer says so

## Limits

- **Types of a part:** those of S-020 but `number`, `state`, `relation`, `file`, `secret` and `json`, and besides them `object` with parts, `list` of one type, and `any`. A part that should point to a record is a relation
  beside the field.
- **Size:** one value has at most 256 KB, 30 levels and 10,000 entries in all its lists. 30 is from the list of risks, since the oldest supported MariaDB takes no more than 31. The others are starting values.
- **At most 20 parts** of a collection can be looked for, together with those of S-064, and 100 values of each in one record. More fails with `input.invalid`.
- **Sorting and grouping** by a part is not possible. A field of its own does that.
- **Rights and `personal`** hold for the whole field. If a part is only for some people, it needs a field of its own.
- **A secret** has no place here: no part is hidden in the history or in an answer. The check of the app warns about a part named like one, such as `password` or `token`.
- **Text is text:** nothing in a value is run, followed or shown as HTML.
- **Lists of records** leave the field out unless somebody asks for it by name.
- **An index or `title`** cannot name such a field: that fails with `schema.invalid_value`.
- **If several errors apply,** the order of S-049 holds.

## Both databases

The same values are taken and refused, and the same records found. A number with more digits than allowed is refused by both, and not cut.

## Not included

- Changing one part without sending the whole value, and two people who change different parts. Blocks can do that (S-064).
- Fields that a workspace adds (DAT-14).
- Links to records from inside a value.
- Making a form from an example or from the description of another system.

## Open questions

None.
