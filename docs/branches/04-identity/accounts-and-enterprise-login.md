# Accounts, membership and enterprise sign-in

An account proves who someone is. A membership says what they are in one workspace. Most takeover bugs come from mixing the two, so each has its own lifecycle.

## Linking accounts

Matching email addresses never link two accounts. A link needs one of these:

- The person is signed in and proves the second method in the same flow.
- The provider vouches for the email, the local email was already verified, and the realm lists that provider as trusted. This is off by default.

If someone registers a victim's address first and never verifies it, that account's password, links and sessions are removed when the real owner proves the address.

Accounts in different realms are never merged. A workspace-only user can later move to a shared realm by proving both accounts. The `member` record keeps its ID and only its realm and subject change, so content is untouched (IDN-02).

## Membership states

| State     | Can sign in to the workspace | Counts as                            |
| --------- | ---------------------------- | ------------------------------------ |
| Invited   | No                           | Pending                              |
| Active    | Yes                          | Member                               |
| Suspended | No                           | Member, with roles kept              |
| Removed   | No                           | Name kept for history, roles deleted |

Removal never deletes the record, because content refers to it. Privacy erasure replaces the profile with a placeholder. The same applies if the identity itself is lost: the member stays, without a way to sign in, until an admin links a new one.

Suspending or removing a member emits `member.access_ended` through the outbox. Jobs, timers, connections and open streams react to it.

[S-059](../../specs/S-059-get-the-first-person-in-and-invite-others.md) decides how invitations work, and how the first person gets in. **Invitations** are single use, last seven days and are stored as a hash. The invited email must be verified by the account that accepts. Roles are checked twice: when the invitation is sent and when it is accepted, so an inviter who lost a role cannot still hand it out.

## Large outside audiences

Customers, vendors or applicants can number 100,000 or more in one workspace. They are ordinary members with narrow roles. All of this section is planned.

- **Self-registration** is off by default. When on, it gives one named role and needs a verified email.
- New accounts are limited to 5 per hour for each network address, with an optional challenge plugin. Unverified accounts are removed after 7 days.
- An invitation list of up to 50,000 people runs as a batch.
- Member lists use cursor pages, indexed search on name and email, and capped counts.
- One role can cover every party. An assignment scoped to a seller or supplier record limits what each person sees (AUT-07).

## Imported passwords

An import may include password hashes with a scheme name. The matching verifier checks the old hash at the first sign-in and then stores a new one. Unknown schemes are rejected at import, and those people reset their password. Imported sessions and second factors are never accepted.

## Single sign-on for one workspace

1. An admin registers a provider for the workspace. This is a high-risk action.
2. They prove control of each email domain through DNS. The proof is checked again every week.
3. They test it with their own account.
4. They can then require it. One owner keeps a break-glass method, and its use raises an alert.

Two rules stop a hostile provider in a shared realm:

- **A federated session opens only workspaces that trust that provider.** The administrator of company A's directory can issue a sign-in for any of its users. That must not open company B, even if the same person belongs to both.
- **A verified domain does not claim existing accounts.** When an address already has an account, its first single sign-on requires the old method once.

Removing a provider ends its sessions. Better Auth [does not do this itself](https://better-auth.com/docs/plugins/sso.md).

## Automatic provisioning

One SCIM connection controls the members of one workspace. It never controls the global user.

| Directory sends | We do                                                        |
| --------------- | ------------------------------------------------------------ |
| Create          | Create an active member, linked by the directory's stable ID |
| Set inactive    | Suspend the member and end that workspace's access           |
| Delete          | Same as remove                                               |
| Group change    | Update a group that mirrors the directory group              |
| Email change    | Update the member profile, never the sign-in identity        |

Admins map mirrored groups to roles. A mapping is checked like any other role assignment, and `Owner` cannot be mapped. Mirrored groups are read-only in the admin.

Better Auth's SCIM package is the candidate for this. Our part takes the user's full desired state and applies it. It must be idempotent, and nothing is granted without it. For an isolated workspace, it writes an outbox entry and a job updates the member (BEH-02).

If the directory asks to suspend the last owner, we refuse with an error and alert the workspace.

## Account recovery

Recovery is treated as a sign-in path, not a support favor. [NIST](https://pages.nist.gov/800-63-4/sp800-63b.html) requires a notice after every recovery, and at level 2 more than one emailed code.

| Profile | Accepted recovery                                                 |
| ------- | ----------------------------------------------------------------- |
| basic   | Emailed code or saved recovery code                               |
| staff   | Saved code plus emailed code, or one code plus a remaining factor |
| high    | Two administrators start it. The person registers new factors     |

- Recovery ends all sessions and notifies every known address.
- It never removes the second factor by itself.
- In a federated workspace, the directory handles recovery.
- An administrator can start recovery but never sees or sets a password.

## Depends on

- IDN-01, IDN-02: accounts and members are separate records.
- IDN-03: the provider does the protocol work.
- TEN-02, TEN-03: isolated workspaces keep members away from shared users.
- BEH-02: changes cross databases through the outbox.
- AUT-01, AUT-07: groups and scoped roles give access.

## Affects

- AUT-07: mirrored groups are ordinary groups.
- AUT-10: suspension must raise the member's access version.
- Trust: provider changes, recovery and break-glass use are audited.
- Experience: the admin needs provider setup, domain proof and invitations.
