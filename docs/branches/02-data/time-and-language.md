# Time and language

These rules apply to every branch. The framework calculates time and prepares text itself, so results do not depend on which database or server is used.

## Kinds of time

| Type (DAT-16) | Means                                                                   | Example                    |
| ------------- | ----------------------------------------------------------------------- | -------------------------- |
| datetime      | An exact moment, in UTC to the millisecond                              | Created at                 |
| date          | A calendar day, no zone                                                 | Invoice date               |
| time          | A clock time, no zone                                                   | Opens at 09:00             |
| zonedDatetime | A planned local time in a place, with zone name and calculated UTC time | Meeting at 09:00 in Berlin |

A `date` is never converted between zones. This prevents a date from moving by a day.

A future local time keeps its zone name, since governments change offsets. When time zone data changes, a job recalculates future instants and reschedules their timers. Zones are IANA names such as `Europe/Berlin`. Fixed offsets are refused in `zonedDatetime`.

When clocks change, some local times happen twice and some never happen. The default takes the earlier of two, and moves a missing time forward by the gap. A schedule can choose to reject instead.

MariaDB uses `datetime(3)`, not `TIMESTAMP`, because `TIMESTAMP` [converts through the session's zone](https://mariadb.com/docs/server/reference/data-types/date-and-time-data-types/timestamp). Connections on both engines are fixed to UTC.

## Temporal

Core code and plugins use Temporal types. The older `Date` appears only where a library needs it. APIs carry ISO 8601 text.

[Node.js 26](https://nodejs.org/en/blog/release/v26.0.0) enables Temporal by default, and it is our minimum version (EVO-09). No replacement library is needed. The process checks for Temporal at startup, since a custom Node build may lack it.

## Whose day is it?

"Today" needs a zone. The order is:

1. The zone named in the rule, report or schedule.
2. The zone of the record, if its collection declares a zone field. This is planned: a schema file cannot declare one yet.
3. The workspace zone, which is required and starts as `UTC`.

A person's own zone affects display and shortcuts in the admin only. If it changed the meaning of a saved filter, two people would see different records. "Now" is read once per action, so every rule in the action agrees.

Business days and holidays use the calendar interface in the core. A plugin supplies the calendars.

## Time buckets

The databases do not calculate days or months. Their zone data can differ from Node's. The framework calculates the start of each bucket with Temporal and sends the boundaries to SQL as instants. Days of 23 or 25 hours then come out right on both engines. A query can have at most 1,000 buckets.

## Languages

Locales use BCP 47 tags such as `pt-BR`. Each workspace has an ordered list, a default and up to three fallback steps per locale. Fallback loops are refused.

There are two ways to translate:

|                         | Translated field                      | Locale layer (DAT-12)         |
| ----------------------- | ------------------------------------- | ----------------------------- |
| Storage                 | One value holding all languages       | One row per locale            |
| Fits                    | Labels, categories, status names      | Articles, pages, long content |
| Separate publishing     | No                                    | Yes                           |
| Separate permission     | No                                    | Yes                           |
| Two translators at once | Same record, so versions can conflict | Independent                   |

The test is simple. If languages are edited and published together, use a translated field. If each has its own state, use layers. A collection uses one method, not both.

In a layered collection, fields such as a price are stored once in a shared row, and locale rows hold only translated fields (DAT-22).

## Fallback

- The caller names a locale and chooses whether fallback is allowed. Public reads allow it by default, and editing screens do not.
- Translated content falls back as a whole row, so one text never mixes two languages by accident.
- The layer is resolved within a locale before trying the next locale. For a preview the order is German draft, German published, English draft, English published.
- An empty field inside an existing translation stays empty. Editors see a mark for it.
- A translated field has no row, so it falls back by value. An empty text does not fall back.
- The response names the locale used.
- Filters and sorting use the same resolved value the reader sees. That costs a join per fallback step, which is one reason for the limit of three.
- Writes never fall back. A write names one locale.

Error messages carry a stable code and parameters. Clients translate them (CON-02).

## Text that is stored in prepared form

The rules for comparing and sorting text are on Queries and conditions (DAT-21). In short, exact tests compare characters after NFC. Case-insensitive tests and default sorting use a folded copy made by the application. Unique names use a second copy that keeps accents. This avoids PostgreSQL's nondeterministic collations, which [cost performance and restrict pattern matching](https://www.postgresql.org/docs/current/collation.html).

Folded copies, search words and calculated future times are all derived data. They depend on Unicode or time zone rules that change with a Node.js upgrade. Each therefore stores the version of the rule that made it (DAT-41):

1. An upgrade that changes a rule ships a new version beside the old one.
2. Old and new processes keep using the old version during the rollout.
3. A job writes new values and checks unique constraints. Two names that become equal are reported, never merged.
4. Reads switch when the job is complete.

Language-aware sorting uses the database's own library instead. Its indexes must be rebuilt when that library changes.

## Depends on

- DAT-01: results must agree on both engines.
- DAT-04: types and translation are declared in schema.
- DAT-22: layer order and shared rows.
- DAT-10, DAT-12: index tables and layered rows.
- EVO-09: Node.js 26 supplies Temporal and language data.

## Affects

- DAT-16, DAT-21: field types and text folding follow these time and version rules.
- BEH-03, BEH-05: timers, schedules and clocks use these types.
- DAT-34, DAT-38: search profiles and time buckets.
- CON: date formats, locale parameters and error text.
- EXP: display zone, locale switch and fallback markers.
- OPS: time zone updates and rebuilding derived values after an upgrade.
