# S-042: Hand out and explain access

Status: accepted

**Two parts wait for a test.** Nobody builds them before, and all the rest does not depend on them:

- S-042.4 where the app uses several servers of a Galera cluster (AUT-10). On one server it does not wait.
- The number of rules for one person (AUT-12), so `access.too_many_rules` and its warning.

## Purpose

Nobody can hand out a rule that is wider than their own, neither to a friend nor to an AI agent. What was taken from a person is gone
at once. And when somebody asks why a person can or cannot see a ticket, there is an answer.

Roles, grants and restrictions work as in S-025. Ana has the role `agent`, for the tickets of her teams. Ben is an administrator: he
may assign roles, and his own grants cover all tickets, but not `billingNotes`. Olga is the owner of the workspace.

Follows AUT-01, AUT-03, AUT-10, AUT-11, AUT-12, AUT-14, CON-16 and RFC 4.

## Stories

### S-042.1: Give no more than you have

As an owner of a workspace, I can let others hand out roles, so that they do not become more powerful than I made them.

Acceptance criteria:

- Given Ben, when he gives the role `agent` to a new member, then it succeeds. When he gives `billing`, which can change `billingNotes`,
  then it fails with `access.not_held`, names the grant, and nothing changes
- Given Ben makes or changes a role, a token or an account for a service, when it would hold more than he has, then it fails in the same
  way
- Given a grant with the same condition as Ben's and one more part added with "and", when he gives it, then it succeeds. If it cannot
  be shown that a grant is equal or stricter, or if the new part uses a field that Ben may not read on every record, such as
  `billingNotes`, then it fails with `access.not_held`: who sees which ticket would tell him the text
- Given Ben changes or removes a role, when he does not hold all that it gave before, or somebody has it who holds more than he does,
  then it fails with `access.not_held`
- Given Ben made a role that covers all fields of a ticket, or all except some, when a later release adds a field, then the role does not cover it. Whoever opens the role
  sees which fields were added since, and it covers one only after they said yes to that field. A save without such a yes, for example of a new title, opens nothing. A yes to a field
  that they do not have themselves fails with `access.not_held`
- Given Ben makes, changes or removes a restriction, when it is sent, then it fails with `access.denied`. Only an owner can, and
  nobody can change one that the app brings with it
- Given Ana, who may not assign roles, when she gives one, then it fails with `access.denied`
- Given Ben, when he gives himself a role, takes one from himself, or changes one that he has, then it fails with `access.own_roles`.
  He can leave the workspace
- Given Ben, when he takes a role from Olga, or changes any member who holds more than he does, then it fails with `access.not_held`
- Given Olga, when she gives any role of her workspace, also to herself, then it succeeds
- Given Olga is the only owner who is not suspended, when she leaves, gives up that role, or is suspended or removed by anyone, then it
  fails with `access.last_owner`. If two owners leave at the same moment, one of them fails
- Given the rule for tickets depends on teams, and a role may change teams, whatever else it may do, when the app is checked or that role is
  saved, then there is the warning `access.open_attribute`, which names the role and `team`: its holder can join a team, and
  so reach its tickets
- Given Ben last proved who he is more than 10 minutes ago, when he gives a role, or makes or widens a role, or changes or removes a restriction, then it fails with
  `auth.step_up_required`: somebody else may sit at his open browser. Taking a right away needs no such proof, so that it is never held up. The same holds for Olga
- Given any of these changes was made, when somebody who may manage members reads the history, then it says who gave or took what, from whom, and when
- Given Ana may read the history of every record, and may not manage members, when she reads the history in any way, then she sees of roles, invitations (S-059), receivers (S-060) and tokens
  (S-061) only what is about herself: her own roles and tokens. Nothing says that an entry is missing. Whoever has the right to one of these sees its entries

### S-042.2: Let an agent work for a person

As a member, I can let an AI agent or a token act for me, so that it helps me and never does more than I may.

Acceptance criteria:

- Given Ana's agent has a role that reads all tickets, when it lists tickets for her, then it gets those of her teams
- Given Ana's token is for reading only, when it is used to close a ticket that she may close, then it fails with
  `auth.missing_scope`
- Given an agent or token of Ben or Olga, when it gives or takes a role, or makes or changes a role, restriction, token or account for a
  service, then it fails with `access.person_only`, whatever its person may do. The same holds for an account for a service
- Given Ana loses a role, when her agent or token uses it, then it is refused, with no change to either
- Given Ana is suspended, when her agent, token or a waiting job acts for her, then it fails with `auth.principal_inactive`. The same holds in every workspace when the operator blocks
  her as a user. Both count from the next request on every server: none goes by what it looked up before
- Given her token or agent is stopped, when work that it began is still waiting or running, then that stops too (S-061.4)
- Given Ana's agent hands work to a second agent and that one to a third, and each of the three lacks another right that Ana has, when the
  third acts for her, then it has none of these three rights: every agent in the chain counts, not only the last
- Given such a chain, when the first agent is stopped, then the second and third do nothing more for Ana through it from the next request on,
  and work that they began for her stops too (S-061.4)
- Given the agent closed a ticket, when I read its history, then it names both Ana and the agent

### S-042.3: Ask why

As an administrator, I can ask why someone may or may not do something, so that I can correct the right rule.

Acceptance criteria:

- Given Ben may explain access, when he asks why Ana cannot close a ticket that he can see, then he gets the grants, conditions and
  restrictions that decided, and which of them failed
- Given any person and action, and a record that Ben may see, when he may also read everything that the conditions use, and Ben asks and the person tries, then both give the same yes or no
- Given a ticket that Ben may not see and Ana may, when he asks about Ana and this ticket, then the answer equals the one for an ID
  that nobody has
- Given a condition uses something that Ben may not read, on this ticket or on a related record such as its customer, when he asks, then he sees that such a condition exists, and not
  whether it passed. If the answer depends on it, he gets neither yes nor no, but that he may not know
- Given Ana, when she asks about herself, then she gets yes or no and a general reason, but no conditions. For a ticket that she may
  not see, the answer equals the one for an ID that nobody has
- Given Ana asks about another member, when it is sent, then it fails with `access.denied`
- Given Ben asks, when he gets the answer, then nothing was changed, and no action ran

### S-042.4: Take access away at once

As an administrator, I can take a role away and trust that it is gone, so that a person who left a team reads nothing new.

Acceptance criteria:

- Given Ana lost the role `agent`, when her next request arrives, also at another process or another server of the cluster, then it is
  refused
- Given Ana lost the role, and then a ticket was written, when she asks for it, then she never gets it
- Given a bulk change of Ana runs in portions, when she loses the role, then the portions after it change nothing, and the result says
  which records were left out
- Given Ben made an account for a service, when somebody suspends or removes him or takes his roles, then they are shown this account
  and that Ben may know its secret, and can replace the secret in the same step. The old secret then fails from the next request.
  The account itself belongs to the workspace and works on
- Given they do not replace it, or Ben left by himself, when an owner looks at the accounts, then this one is marked until somebody
  replaces the secret
- Given a long export or bulk change of Ana runs, when she is taken out of team Red, or loses in another way what a rule asks of her, then no later portion holds or changes a Red ticket, whatever
  was written to it since. The portions before it stay
- Given Ana's change was checked before she lost the role or left the team, when it is saved a moment later, then it counts as made before

### S-042.5: Ask what somebody may, without doing it

As a plugin author, I can ask what the person before me may see and save, so that my plugin, which has rights of its own, shows and does no more for them than the app allows.

In the examples, the plugin `drafts` keeps a new title and a new price of a page.

Acceptance criteria:

- Given Tom may read the title of pages and not the price, when he opens the draft and the plugin asks, then it gets the title, and hears that the price is closed to him. A link to a record that he may not read is marked as unavailable
- Given the draft moves the page to another team, when Tom may read only pages of one of the two teams, then the answer is the same as for a page that does not exist. A field counts as readable only if he may read it before and after
- Given the plugin asks whether Tom may save these values, when he then tries it himself, then both give the same yes, or the same error with the same fields. The question looks at rights alone: a wrong version, a value that is taken, a lock and a hook can still stop the change
- Given the values link to a record that is hidden from Tom, or set a state, when the plugin asks, then it is a no, as `data.not_found` or `access.field_denied`, which name the field
- Given the plugin asks and saves in one change, when somebody takes Tom's role away or changes the page at that moment, then that happens before the question or after the saving, and never in between
- Given Tom plans the change for tomorrow, when the job runs and asks, then his rights of tomorrow count. If he has lost them, is suspended, or the token with which he asked has ended, then it is a no
- Given such a job changes a page with the role of the plugin, when somebody reads the history, then it names the role as the one who did it, and Tom as the one who planned it, to those who may see such names
- Given nobody is there, such as in work at fixed times, on an address for everybody, for a signed message, or in a job from a release that did not note who planned it, when the plugin asks, then each answer is no
- Given an agent acts for Tom, when the plugin asks, then it is a yes only if both may do it
- Given the plugin may not read all of `employee`, when it asks what Tom may do there, then it fails with `access.denied`: the answer would tell what stands in the record. If one record is hidden from the plugin, the answer is that of a record that does not exist
- Given the plugin wants to ask about anybody but Tom, or who he is, when its author looks for a way, then there is none
- Given an admin needs all that Tom may do, for its menu, when the app has agreed to that, then it gets each right of his, with the fields, and whether it holds always or only sometimes. Without the yes of the app, it fails with `access.denied`
- Given an answer is yes, when the plugin goes on, then it has no more rights than before

## Limits

- **If several errors apply,** who asks comes before what they may do. So every error that starts with `auth.` comes first, but for two. `auth.missing_scope` comes after `access.person_only`: otherwise an assistant would ask its person for more rights, and they would not help. `auth.step_up_required` comes after `access.denied`: nobody is asked to prove who they are for something that they may not do. Then the first of these is given: `access.person_only`, `auth.missing_scope`, `access.denied`, `auth.step_up_required`,
  `access.own_roles`, `access.not_held`, `access.last_owner`, `access.too_many_rules`. An agent of a suspended person that gives a role
  gets `auth.principal_inactive`, and a token for reading only gets `access.person_only`.
- **When sign-ins cannot be looked up,** because the place where they are stored cannot be reached, a server lets a person go on whose sign-in it checked less than 15 minutes
  ago. A sign-in that was closed meanwhile can still work there for that time, and so can that of a user whom the operator blocked. Everything else in this spec counts at once even then. Whoever changes roles, makes a
  token or needs a second proof gets `system.busy`, and so does everybody where the app asks for the highest security, and everybody whose sign-in this server last checked longer ago, or never. The operator can take the 15 minutes away. Tokens and agents never have them (S-061.4).
- **A connection that stays open** gets nothing more after 30 seconds at most, once its sign-in, token, person or right is gone.
- **The secret** of a token or of an account for a service is shown once, when it is made or replaced. It never stands in a list, the
  history, an error or a log.
- **Rules with a condition:** after joining those that are alike, one person can have at most 50 for one action. A change that would
  exceed this fails with `access.too_many_rules`, and names the roles. From 20 on, there is a warning. If it is passed without such a change, for example by a
  new release of the app, access goes on working, and the owners are warned. The design plan proposes
  these numbers, and AUT-12 tests them.
- **The same rule can open other records.** Someone who gives "tickets of my teams" to a person in Blue lets them read Blue tickets,
  also when they cannot read these themselves. The guide for app developers says so.
- **A file link** that was already given out works for up to 5 minutes more.

## Both databases

The answers are the same. How a server of a Galera cluster learns of a change made on another one is what AUT-10 tests.

## Not included

- Making sure that a plugin asks. One that forgets it can show more than it should: its author has to test that.
- The rules themselves and how they decide (S-025).
- Whether somebody who left a team may still fetch the file of an export that was made before.
- Trying out a change of roles before it is saved, and regular reviews of who has what (AUT-13, AUT-14).
- Automations with an account of their own (AUT-09), share links (AUT-04), and approval by a second person (AUT-13).
- Roles from a directory of a company, and signing in.

## Open questions

None.
