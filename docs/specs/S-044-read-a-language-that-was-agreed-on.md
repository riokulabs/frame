# S-044: Read a language that was agreed on

Status: accepted

**One record in several languages can be built now, lists cannot.** [RFC 44](../rfcs/0044-drafts-and-languages.md) has the design of S-044.1 for one record, and of
S-044.3.

**S-044.2 waits for a test, and nobody builds it before.** Reading large lists in several languages was too slow (DAT-22, Q-DAT-3). Another
way, which keeps all that is written here, is still to be measured. If it is too slow as well, filters and sorting may use only the language
that was asked for, and S-044.2 changes. What S-044.3 says of a change set waits as in S-026. One language of a draft can be published alone.

## Purpose

A shop has its pages in English, German and French, and not every page is translated yet. A reader never gets an empty page, or one
that mixes two languages.

The example is the collection `page` of S-026, with a price, and a title, subtitle and text in each language. The workspace says that
French falls back to English.

Follows DAT-12, DAT-22, DAT-40, S-025 and S-026.

## Stories

### S-044.1: Get a text for every page

As a member, I can say which language stands in for another, so that readers never get an empty page.

Acceptance criteria:

- Given a page without a French text, when a reader asks for it in French, then they get the whole English text, and the answer names
  the language
- Given a French text with an empty subtitle, when it is read in French, then the subtitle is empty: two languages are never mixed
- Given the French text is deleted, or exists only as a draft, when a reader asks for French, then they get the English one, and do not
  learn of the draft
- Given a page that exists only as drafts, when a reader asks for it in any language, then the answer equals the one for an ID that
  nobody has (S-026)
- Given a request that allows no other language, or a page without a text in any language of the order, when it is read, then the
  answer says that there is no text in this language, and gives no other one. A text that the reader may not read, or a draft, counts as
  none, and nothing tells the difference
- Given a person who may read the English text and not the French one, when they ask for French, then the answer is the same as if
  there were no French text
- Given languages that fall back to each other in a circle, or one that the workspace does not have, when this is saved, then it
  fails with `input.invalid`
- Given French is taken out of the languages, when it is added again, then its texts are there as before. In between, it is a language
  that the workspace does not have
- Given the order of languages is changed, when the next request arrives, then the new order counts
- Given a member without the right to change the languages of the workspace, when they try, then it fails with `access.denied`. An agent, a
  token or an account for a service gets `access.person_only`, as for its time zone (S-046)

### S-044.2: Find what one sees

As a member, I can search and sort in my language, so that a list fits the texts that it shows.

Acceptance criteria:

- Given a list in French, when it is filtered or sorted by title, then each page counts with the title that the reader gets, also when
  that one is English
- Given a word that stands only in a French text which the reader may not read, when they search for it, then the page is not found that
  way
- Given that list, when it is counted, then each page counts once, whatever number of languages it has
- Given a page that has only a German text, or whose only text the reader may not read, when they list, search or count in French, which falls
  back to English alone, then the page is not there and not counted: a list never shows a page without a text

### S-044.3: Change one language alone

As a member, I can work on one language, so that translators do not wait for each other.

Acceptance criteria:

- Given two members, when one saves the German and the other the French text at the same moment, then both are saved. What somebody
  else saved meanwhile in another language is no conflict. The same holds between a language and the fields that are the same in all of them
- Given a page without a French text, when someone saves a French title, then only French changes: a change never goes to the language that
  stands in
- Given Tom may not read the French text of a page, when he saves or deletes one, then it fails with `access.denied`, whether there is one
  or not
- Given a colleague has a French draft that Tom may not read, when he saves a French draft, then it fails with `data.conflict`, and
  nothing is replaced
- Given only the German text is in a change set, when it is published, then the English text and the price stay as they are
- Given the price is changed, when it is published, then it is the same in all languages

## Limits

- **Falling back** goes through at most three more languages. An order with a fourth fails with `input.invalid` when it is saved.

## Both databases

The answers are the same, also the order of a list (S-050).

## Not included

- Translating, the screens for it, and a list of the pages that lack a language.
- Labels with all languages in one field (DAT-40).

## Open questions

None.
