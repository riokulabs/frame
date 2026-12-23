# S-058: Keep files with a record

Status: accepted

Decisions used: TEN-02, OPS-02 (Agreed); DAT-30, DAT-31, DAT-32, DAT-33 (Recommended)

## Purpose

A drill comes back broken. Ana takes three photos, and they have to stay with the return, for those who may see it.

A **file** belongs to one field of one record. It is **checked** before anybody gets it. A **size** is a smaller picture that the app makes
from it, such as `small`. A **picture** is a file of a kind from which sizes are made: `jpg`, `png`, `gif`, `webp` or `avif`, and not `svg`. The **storage** is the place where the content of files lies.

In the examples, `return` has the field `photos` for several pictures, and `article` has `picture`, which everybody on the internet may
see. What S-023, S-025 and S-049 say about fields holds here too, and adding or removing one of several works as in S-054, for
files as for links. All of this holds for a person, an agent, a job and a plugin.

## Stories

### S-058.1: Say which files belong here

As an app developer, I can say which files a field takes, so that nobody puts a program where a picture belongs.

Acceptance criteria:

- Given `photos` has the type `file` with `"kinds": ["jpg", "png"]`, `"many": true`, `"maxSize"` in MB and `"sizes"` with a name, width and
  height, when the schema is read, then it succeeds
- Given `kinds` is missing or empty, or names a kind that the framework does not know, when it is read, then it fails with
  `schema.missing_key` or `schema.invalid_value`, which names the kinds there are. There is no word for "all"
- Given `required` stands at a field for one file, when it is read, then it succeeds, and a return without that file is refused with `input.invalid`. Together with `"many": true` it fails with
  `schema.invalid_value`, as for links (S-054)
- Given `sizes` stands at a field that takes no pictures, such as one with only `svg`, when it is read, then it fails with `schema.invalid_value`. At one that
  takes `jpg` and `svg`, it succeeds, and an `svg` says that it has no sizes
- Given `"public": true` stands at a field without `sizes`, or at one that also takes other kinds than pictures, such as `svg`, when it is read, then it fails with
  `schema.invalid_value`
- Given `article.picture` has `"public": true`, when a field gets that in a collection that has records, then finishing the migration needs a yes for it
  (S-023.3): files become open to everybody
- Given `kinds` or `maxSize` becomes stricter, when that release runs, then files from before stay, and new ones follow the new rule

### S-058.2: Add a file, also on a bad line

As a member, I can add a file from anywhere, so that it does not end up in a chat.

Acceptance criteria:

- Given Ana may not change `photos` of this return, or make a return with photos, when she wants to add one, then it fails as any change of the
  field would (S-025), before anything is sent
- Given a file of a kind or a size that the field does not take, when she wants to add it, then it fails with `file.kind_not_allowed` or
  `file.too_large`, which names what is allowed. If more arrives than she said, then it stops, and nothing of it is kept
- Given the line breaks after 40 of 60 MB, when she goes on within 24 hours, then no more than 16 MB are sent again
- Given all has arrived, when it is not checked yet, then she can save the return with it, and everybody who may see the photo reads that it
  is being checked. Nobody can fetch it, also not Ana: that fails with `file.not_ready`
- Given a file calls itself `photo.jpg` and holds something else, when it is checked, then nobody can ever fetch it, its content is
  deleted, and in its place stands that it was rejected, and why, in words of the framework. Whoever may read the field and fetches it gets
  `file.rejected`, and everybody else the answer for a file that does not exist
- Given somebody replaces the content during or after the check, when a member fetches the file, then they get what was checked
- Given the app requires a search for viruses, when that finds one, then the file is rejected. When the search cannot run, then the file is
  not ready until it could. If the app does not require it, the file says that nobody searched
- Given Ana sent a file for this field and did not save it, when somebody else names it, or she names it for another record or field, then it fails with
  `data.not_found`. After 24 hours it is gone
- Given a file that is saved with another record, when somebody names it for this one, then it fails with `data.not_found`, also if they may read
  that file: a file belongs to one record, and nothing is copied by naming it
- Given a worker is killed while it checks, when another one goes on, then the file ends up ready or rejected, once

### S-058.3: Let only those see it who may

As a member, I can trust that a file is as confidential as its record, so that I can store a sensitive one.

Acceptance criteria:

- Given Tom may read `photos` of this return, when he fetches one, then he gets it. If he may not read the field or the return, then the answer
  is the one for a file that does not exist
- Given Tom got an address for a photo, when 5 minutes have passed, then it no longer works. Until then it works for whoever has it, also after
  Tom lost his rights, and only for this one file
- Given a file of a kind that can run programs in a browser, such as `svg` or `html`, when anybody opens it, then it is saved and not
  shown. No file is ever shown under the address at which the app itself runs
- Given a picture in a field that is public, when somebody without a sign-in has its address, then they see it. The address cannot be guessed, stands
  only where the field can be read, and shows only sizes
- Given the same picture, when somebody asks for the original in any way, also through the history or an export, then they get it only if they may change this
  field of this article. Everybody else hears that there are only sizes, and nothing of what the original holds
- Given Tom may read this article and make articles, but not change the picture of this one, when he copies it, then the copy has no picture. The answer says
  so, but only for a field that he may read. If an article needs one, then copying fails with `access.denied`. Whoever gets the original here gets it in the copy too
- Given a release takes `"public": true` away, when the last server of the release before has ended, then no address from before is answered any more, and
  the rights to the field count for every file. If a later release makes the field public again, then each picture gets a new address
- Given two workspaces store the same file, when that happens, then neither can notice it, and each has its own
- Given the name of a file holds `../` or a line break, when it is stored or shown, then the name is only text and never a path (S-020)

### S-058.4: Show a picture that fits

As an app developer, I can show a picture in the size that I need, so that a page is fast and tells nothing by mistake.

Acceptance criteria:

- Given a photo of 12 MB, when it was checked, then each size that the field names is there soon after, and fits into its width and height
  without being cut or made larger
- Given the phone wrote into the photo where and when it was taken, when a size is made, then nothing of that is in it. The original keeps it
- Given a picture that is damaged, or has more than 50 million points, when sizes are made, then it says that there are none, no other work stops, and
  the original can be fetched by whoever may get it (S-058.3)
- Given a release adds a size, when it runs, then pictures from before get it too. Until then they say that it is missing

### S-058.5: Let it go, and get it back

As a member, I can undo a deletion with its files, so that a wrong click does not cost the proof.

Acceptance criteria:

- Given Ana removes a photo, or deletes the return, when that is saved, then nobody gets a new address for it, and a public one is no longer
  answered by the app
- Given the return is restored within 30 days, when that is done, then its photos are there, in their order, with their sizes
- Given Ana removed a photo by itself, when somebody who may change `photos` puts it back into the same return within 30 days, then it is there again
- Given it cannot come back any more, when 35 days have passed since it was removed, then its content is gone. That time is never
  shorter than the one for which backups are kept
- Given the values of `photos` are removed for good (S-049.5), when that is done, then the content and all sizes are gone at once
- Given the storage cannot be reached, when Ana works, then everything without files succeeds. Fetching or adding one fails with
  `file.storage_unavailable`, and the return stays as it is

## Limits

- **Sizes:** a field names at most 20, each with its own name, which follows the rules for names of fields (S-020), and with a width and a height from 1 to 10,000 points.
  Anything else fails with `schema.invalid_value`. These are starting values.
- **The size of a file** is at most 100 MB if a field says nothing, and at most 5 GB. A MB is 1,000,000 bytes, and a GB 1,000 MB. **One field** holds at
  most 100 files. More fails with `file.too_many`, which names the limit.
- **Kinds** are `jpg`, `png`, `gif`, `webp`, `avif`, `svg`, `pdf`, `txt`, `csv`, `html`, `docx`, `xlsx`, `pptx`, `odt`, `ods`, `zip`, `mp3`, `mp4` and `eml`.
  Sizes are made of the first five, the pictures. Nothing is unpacked. This list is a proposal, and can grow.
- **Order:** files of one field stand in the order in which they were added, and a whole list can give another one. A file has a name and may have a
  text that describes the picture.
- **Checked** means: the kind fits the content, and the search for viruses, if required, found nothing. It does not mean harmless: a `docx` can still
  lie.
- **The state of a file** is no change of the record: its version stays, also for an append-only one.
- **A public picture** is seen by whoever has its address, also when its article is hidden from them later. Those who copied it keep it, and others on the way may
  keep it for a time.
- **A field for files** has no default, and a migration can fill in none (S-023).
- **`title` and an index** cannot name a field for files: that fails with `schema.invalid_value`. `require` of a transition can, and then asks for at least one.
- **Finding:** a condition can ask whether a field has a file. Nobody can sort or group by it.
- **The place where a photo was taken** stays in the original: for whoever may read the field, and for a public one only for whoever may change it. So
  `personal` should be true.
- **Copying a record** copies the files whose original the person could fetch, and no others (S-058.3). One that is still being checked comes along only if
  the person could fetch its original once it is ready. It is ready or rejected in both when the check ends. Afterwards neither depends on the other.
- **How much a workspace stores** can have a limit, which answers `limit.exceeded`.
- **A storage on the disk of one computer** suits an app with one server. A server that finds another storage than the one of its database does
  not start, and reports `file.wrong_storage`.
- **If several errors apply,** the order of S-049 holds. Those with `file.` come after `access` errors, and `file.storage_unavailable` is last.

## Both databases

No difference.

## Not included

- Files that many records share, with folders and rights of their own, and files inside a text. They come with content, in the stage Drafts.
- The file of an export, films in several qualities, previews of documents, and cutting pictures.
- Finding words inside files, and which program searches for viruses.
- Moving all files to another storage, and backups of it.
- The page on which one adds files.

## Open questions

None.
