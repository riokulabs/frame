# S-054: Point to several records

Status: accepted

Decisions used: DAT-06, AUT-02 (Agreed); DAT-16, DAT-18, AUT-06, AUT-08 (Recommended)

## Purpose

A service runs on three devices. When one of them fails, everybody wants to know which services are down.

A **relation to many** is a field that points to any number of records of one collection. A **link** is one of these connections. The
examples are `service` with the relation `devices`, and `device`. Ana may read the devices of her own team. Another device is
**hidden** from her.

A link belongs to the record that has the field: here the service changes, and the device does not. What S-020 to S-025, S-049 and S-050
say about relations and fields holds here too. This spec says only what is different.

## Stories

### S-054.1: Describe it

As an app developer, I can say that a field points to several records, so that nobody writes their names into a text.

Acceptance criteria:

- Given `devices` is a relation with the target `device` and `"many": true`, when the files are merged, then it succeeds, and the model
  says at `device` that `service.devices` points to it
- Given `"many": false`, when it is merged, then the model and its hash are the same as without it
- Given such a relation has `required`, `unique`, or `onDelete` with `cascade`, when the file is read, then it fails with
  `schema.invalid_value`, which names the place and says why. One device that goes must not take a service with it
- Given `title` or an index names `devices`, when it is merged, then it fails with `schema.invalid_value`. `require` of a transition may
  name it, and then needs at least one link
- Given `devices` is new in a collection that has records, when I plan a migration, then every record starts without links. Given a relation
  to one becomes one to many, or the other way round, then planning fails with `migration.unsupported_change`

### S-054.2: Add one without disturbing others

As a member, I can add or remove a single link, so that I overwrite nobody's work.

Acceptance criteria:

- Given Ana has version 7 of a service open and Tom adds a device to it, when Ana saves a new name with `expectedEditVersion` 7, then it
  succeeds, and Tom's device stays. With `version` 7 it fails with `data.version_conflict`
- Given Ana and Tom each add another device at the same moment, without a version, when both are done, then both are linked
- Given a device is linked already, when Ana adds it, then it succeeds, and version and history stay as they were. The same holds for
  removing a device that she may read and that is not linked
- Given a device that is hidden, deleted or was never there, when Ana adds or removes it, or sends it in a whole list, then it fails with `data.not_found`, whether it is
  linked or not, and nothing is saved
- Given Ana sends the whole list, when she saves, then it replaces the links to all devices that she may read, and needs `version`. With
  `expectedEditVersion` alone, it fails with `data.version_required`: that number does not rise when Tom adds a device, and the list would
  remove it without a word. Links to hidden ones stay, and nothing in the answer tells how many
- Given one request holds the same device twice, or the whole list together with one to add or remove, when it is sent, then it fails with
  `input.invalid`
- Given a device is deleted while Ana adds it, when both are done, then no service has a link to a device that is gone
- Given an append-only collection has such a relation, when a record is made, then it gets its links. Adding or removing one later fails
  with `data.append_only`

### S-054.3: See and find only what I may

As a member, I find a service through its devices and a device through its services, so that I know what a failure stops.

Acceptance criteria:

- Given one of three devices is hidden, when Ana reads the service, then she gets two, and one mark that there are others. It does not say
  how many. With two hidden ones, the answer is the same but for the devices that she may read
- Given a device, when Ana asks which services run on it, then she gets those that she may read, and no word of others
- Given her rights let her read some services without their `devices`, when she asks that, or puts any condition on `devices`, then it fails
  with `access.field_not_readable`. Her rights alone decide it: the answer is the same for every device, linked or not, and also if there is
  no such service
- Given a hidden device is linked, when Ana looks for services where "some", "none" or "all" of the devices fit a condition, then only
  devices that she may read count, as in S-050.1. Counts and totals agree with the list
- Given somebody sorts or groups services by `devices`, when they ask, then it fails with `input.invalid`: a service would stand in several
  groups
- Given Ana may read a service and not change `devices`, when she adds or removes a link, then it fails with `access.field_denied`, also
  if nothing would change
- Given a grant for services whose devices are all in Ana's team, when one linked device is in another team, then the grant does not hold,
  although that device is hidden from her. With no device at all, it does not hold either (S-025.4)
- Given that grant is Ana's only one to change services, when she removes the last device, then it fails with `access.denied`: a rule has to
  hold before and after

### S-054.4: Delete, and know what was linked

As a member, I can see which links there were, so that a deletion or a mistake can be undone.

Acceptance criteria:

- Given `onDelete` is `restrict` or missing, when somebody deletes a linked device, then it fails with `data.in_use`, which names only the
  collection `service`
- Given it is `unlink`, when a device is deleted, then it is in no service any more, and the version of each of these services rises. The
  other links stay
- Given that device is restored, when a service lost its link with it, then it gets the link back, unless somebody replaced the whole list
  since. Links that were added meanwhile stay
- Given a service is deleted, when that is done, then its devices stay as they are. When it is restored, its links are back, but for those
  to devices that are gone
- Given Tom added one device and removed another, when Ana reads the history of the service, then the entry names both and says which was
  added. Hidden ones are one mark, without a number. The history of a device says nothing about it

## Limits

- **Links of one record:** at most 1,000. More fails with `data.too_many_links`, which names the limit. This is a starting value. A restored
  device gets its links back also above it. Whoever
  comes to it learns how many links are hidden.
- **Order:** links have none of their own. They come by the ID of the record that they point to.
- **A whole list replaces a value for others too:** if Tom sends one, a name that Ana saves with `expectedEditVersion` 7 fails. Single links avoid that.
- **How many come along** with a record is limited like all related records (S-050). The answer says whether there are more that one may
  read. Whoever got only a part of them adds or removes single links: a whole list removes what is not in it.
- **A link has no direction to choose:** if service A points to B, then B does not point to A. A record may point to itself.
- **A global target** (S-021.4) is possible. The relation then has no `onDelete`.
- **A plugin** that adds such a relation to a collection of another owner waits for the test of FND-13, like every added field.
- **The size of a collection** (S-021.6): the relation counts as one field, and has no weight.
- **Deleting a device with `unlink`** counts each service that loses a link towards the 500 records of one action (S-049), and needs the
  rights that S-025.3 names for `unlink`.
- **If several errors apply,** the order of S-049 holds, with `data.too_many_links` last.

## Both databases

No difference.

## Not included

- An order that somebody chooses, such as for the pictures of an article. It comes with files.
- Data about a link, such as since when. An ordinary collection with two relations does that today.
- Links to records of any collection (S-068), and trees.
- Turning a relation to one into one to many (DAT-27).
- At least one link at all times. `require` asks for it at a transition.

## Open questions

None.
