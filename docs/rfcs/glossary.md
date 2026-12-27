# Glossary

One meaning per word. Where other pages use a different word for the same thing, this page is the one to follow.

## Structure

| Word       | Meaning                                                                                               | In the example       |
| ---------- | ----------------------------------------------------------------------------------------------------- | -------------------- |
| Framework  | The packages that every app is built on                                                               |                      |
| App        | One project built with the framework, with its own schema and code                                    | Helpdesk             |
| Core       | The part of the framework that is always present                                                      |                      |
| Plugin     | An npm package that adds something at a published point                                               | csat                 |
| Edge       | A plugin that offers actions through one protocol                                                     | REST, MCP            |
| Capability | A named service that one plugin provides and others use                                               | comm.notify          |
| Stand-in   | A name such as `@pages` in a plugin, for collections or fields that the app names                     | drafts for `page`    |
| Provider   | The plugin that fills a capability                                                                    | @scope/notify        |
| Manifest   | Plain data that says what a plugin needs, adds and may do                                             | plugin.manifest.json |
| Lock file  | The plugins, their versions and manifests, and the provider of each capability, as they were resolved | plugins.lock.json    |
| Setting    | A value that a plugin gets from the configuration, a file, the environment or a workspace             | delayHours           |
| Secret     | A setting that nobody can read again after it was saved                                               | password             |

## Data

| Word           | Meaning                                                                          | In the example |
| -------------- | -------------------------------------------------------------------------------- | -------------- |
| Collection     | A kind of record, with one schema file and one table                             | ticket         |
| Record         | One item in a collection                                                         | Ticket 1042    |
| Field          | One value of a record                                                            | subject        |
| Relation       | A field that points to another record, or to several                             | team           |
| File           | Content such as a picture, which belongs to one field of one record              | photos         |
| State field    | A field that changes only through transitions                                    | status         |
| Transition     | A permitted move between states. It is an action                                 | ticket.close   |
| Model          | The result of merging all schema files. Also called the IR                       |                |
| Migration      | A reviewed file that changes the tables                                          |                |
| Expanding      | The first part of a migration. It adds what the new release needs                |                |
| Contracting    | The second part, started later. It removes what no release needs any more        |                |
| Append-only    | Records that are never edited                                                    | message        |
| History        | The list of changes: of a record, and also of roles, settings and tokens         |                |
| Trash          | Keeps deleted records for a time, so that they can be restored                   |                |
| Question       | Says which records of one collection somebody wants, in which order and how many | Open tickets   |
| Mark of a page | What the answer to one page gives for asking the next                            |                |

## Behavior

| Word             | Meaning                                                                          | In the example       |
| ---------------- | -------------------------------------------------------------------------------- | -------------------- |
| Action           | The only way to change data, except a migration. It succeeds or fails as a whole | ticket.reply         |
| Action catalog   | The list of all actions of an app, as plain data                                 |                      |
| Before hook      | Plugin code before the transaction                                               |                      |
| Inside hook      | Plugin code in the transaction                                                   | csat.create-survey   |
| Change hook      | Plugin code that runs when a named field changes                                 |                      |
| Event            | A record of something that happened                                              | ticket.closed        |
| Subscription     | Code that runs as a job after an event                                           | csat.send-survey     |
| Outbox           | Rows saved with the data that say what must happen next                          | sys\_outbox          |
| Relay            | Reads the outbox, fills the feed and creates jobs                                |                      |
| Feed             | The ordered list of a workspace's events                                         |                      |
| Mark in the feed | A place in the feed, from which a program goes on                                |                      |
| Receiver         | An address that a workspace has set up, and that the app calls after an event    |                      |
| Job              | Work done later by a worker, and repeated if it fails                            |                      |
| Commit record    | One history row per completed action                                             | sys\_commit          |
| Repeat key       | A value from the client that makes a repeat safe. Also called an idempotency key | k1                   |
| Held             | Waiting for a person to approve                                                  |                      |
| Dry run          | Shows what an action would do, and saves nothing                                 |                      |
| Limit            | A number that stops too much of one kind                                         | Requests in a minute |

## Versions

| Word          | Meaning                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| version       | Rises with every change to a record                                                       |
| edit\_version | The `version` at the last time a value was replaced. Added tags and counters do not count |

## People and access

| Word                  | Meaning                                                                                   | In the example  |
| --------------------- | ----------------------------------------------------------------------------------------- | --------------- |
| Workspace             | One customer or group, with its own data                                                  | Acme            |
| Operator              | Whoever runs the app and has access to its server                                         |                 |
| Shared workspace      | One in the same database as others                                                        | Acme            |
| Isolated workspace    | One in a database of its own                                                              | Hospital        |
| System workspace      | The reserved one for the people who run the platform                                      |                 |
| Control plane         | The part that knows every workspace. It holds no customer records                         |                 |
| User                  | A person who can sign in, across workspaces                                               |                 |
| Member                | That person inside one workspace                                                          | Ana in Acme     |
| Owner of a workspace  | A member who may give and take every role in it                                           | Olga in Acme    |
| Administrator         | A member who may manage other members, and gives no more than they have                   | Ben in Acme     |
| Agent                 | A program with AI that acts for a person, and never does more than that person may        |                 |
| Token                 | Lets a program in without a person. It belongs to a member or to an account for a service |                 |
| Account for a service | Belongs to the workspace and not to a person, for a program that works on its own         | shop            |
| Caller                | A person in the browser, one token or one agent, each counted by itself                   |                 |
| Principal             | Whoever is making the request: a member, an agent, a token or a system role               |                 |
| Role                  | A named set of grants                                                                     | agent           |
| Grant                 | Allows an action, perhaps under a condition                                               |                 |
| Restriction           | A condition that everyone must meet. No grant can override it                             |                 |
| Hidden                | There, but not for this person. The answer is the one for a record that does not exist    |                 |
| Attribute             | A fact about the principal that conditions use                                            | teams           |
| System role           | The rights of a plugin or action when it does not act as the person                       | csat.system     |
| Share link            | A secret link to named records and actions, with an end date                              | The survey link |

## Words to avoid

| Do not write                 | Write                      | Why                                                  |
| ---------------------------- | -------------------------- | ---------------------------------------------------- |
| Tenant, organization         | Workspace                  | One word for one thing                               |
| Content type, model, entity  | Collection                 | "Model" means the merged schema here                 |
| Build, compile (for plugins) | Merge                      | Plugin code is not rebuilt                           |
| Policy                       | Role, grant or restriction | It could mean any of the three                       |
| After hook                   | Subscription               | They are the same thing ([RFC 5](./0005-plugins.md)) |
| Taken out (of a plugin)      | Disabled                   | It stays installed, and its data is hidden           |
| Paused (of a workspace)      | Suspended                  | One word for people and workspaces                   |
