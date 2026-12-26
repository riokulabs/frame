# RFC 51: Mail for signing in, and a new password

Status: accepted

Stories: S-033.2 (signing up and a new password), S-059.5 (without what is said of invitations), S-048.2 (the operator's account)

Decisions used: OPS-02, FND-04, BEH-01, BEH-03, IDN-04 (Agreed)

Decisions added or changed: none

## Summary

The framework sends the mails for getting in by itself, over the mail server of the operator. No plugin is needed. In development nothing is sent: the window shows the mail. Whoever forgot their password gets a new one through such a mail.

Mail that has to arrive hours later, such as an invitation, and mail of an app or a plugin come later.

## Example

Olga sets this outside of the app:

```
APP__CORE__MAIL_HOST=smtp.example.com
APP__CORE__MAIL_USER=desk
APP__CORE__MAIL_PASSWORD=file:/run/secrets/mail
APP__CORE__MAIL_FROM=desk@example.com
APP__CORE__MAIL_RETURN=undelivered@example.com
APP__CORE__MAIL_NAME=Acme Helpdesk
APP__CORE__LINK_PAGE=/welcome
```

Before anybody signs up, she tries it:

```
$ fw mail test olga@example.com
Not sent: the mail server does not prove that it is smtp.example.com.
  mail.not_sent, not_trusted
```

She corrects the host, and the second try says "handed over". Later Ana forgets her password:

```
POST /.auth/new-password   {"address": "ana@example.com"}
200                        {"data": {"sent": true}}
```

```
From: Acme Helpdesk <desk@example.com>
Subject: Acme Helpdesk: choose a new password

Somebody asked for a new password for ana@example.com. If it was you, open this within an hour:

https://desk.example.com/welcome#q7Jm…43 characters

If it was not you, do nothing. Your password stays as it is.
```

The page of the app reads the 43 characters, and calls `/.auth/link` and `/.auth/finish` as for signing up. Ana is signed in here and signed out everywhere else, and a second mail says that her password was changed.

## Rules

### The mail account

1. These are new settings of `core`. A workspace can set none of them.

   | Setting        | Type                                                                                                       | Meaning                                                           |
   | -------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
   | `mailHost`     | `string`                                                                                                   | The mail server. Absent: no mail account is set                   |
   | `mailPort`     | `integer`, 1 to 65535, by default 587                                                                      |                                                                   |
   | `mailUser`     | `string`                                                                                                   | Absent: the app does not sign in to the mail server               |
   | `mailPassword` | `string`, a secret                                                                                         |                                                                   |
   | `mailFrom`     | `string`, an address by RFC 45 rule 6                                                                      | The sender                                                        |
   | `mailReturn`   | `string`, an address by RFC 45 rule 6                                                                      | Where the mail server reports what it could not deliver (rule 23) |
   | `mailName`     | `string`, 1 to 100 characters, no control characters                                                       | The name of the app in the mail. Absent: `app` of the config      |
   | `linkPage`     | `string`, a path that begins with one `/` and not two, of letters, digits and `-`, `.`, `_`, `~`, `%`, `/` | The page of the app that takes a link. Absent: rule 9             |

2. `mailHost` without `mailFrom` or without `mailReturn`, and one of `mailUser` and `mailPassword` without the other, give `settings.missing` at the start. For `mailReturn`, the fix says that whoever reads this mailbox can get in as somebody else, so only operators may read it.
3. Without `mailHost`, the app starts all the same (OPS-02). In production, `/.auth/sign-up` and `/.auth/new-password` then give `settings.not_set_up` with 409 for every address, and nothing is saved. An app in which somebody could sign in with a password (RFC 45 rule 2) gives the warning `mail.not_set_up` at the start.
4. In development, no mail is sent but that of rule 22, also if `mailHost` is set. It is the event `window.mail` of RFC 54, with its receiver, its subject and its text. In words, that stands on standard error. It is in no log. So a copy of real settings sends nothing to real people. This replaces RFC 45 rule 14.

### The way to the mail server

5. The connection is encrypted, with TLS 1.2 or newer: from the beginning on port 465, and on every other port with `STARTTLS` before anything else is said. If that fails or the server does not offer it, nothing of the mail and no password goes out.
6. The server proves its name, which is `mailHost`, with a certificate. The code says so to the library itself. Otherwise `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment would switch it off. An authority of the operator's own is given with `NODE_EXTRA_CA_CERTS`.
7. No setting changes rules 5 and 6, and `core.allowUnencrypted` neither. Only if `mailHost` is `localhost`, `127.0.0.1` or `::1`, nothing is encrypted, unless the port is 465. `localhost` then leads to `127.0.0.1` and is not looked up, so nobody can lead it elsewhere. A server that is only at `::1` is named that way. With 465, the certificate is still for the name in `mailHost`.

### What a mail says

8. There are eight mails, in English and as plain text without HTML:

   | Mail               | Goes to                                                                           | Has a link  |
   | ------------------ | --------------------------------------------------------------------------------- | ----------- |
   | `sign-up`          | A free address that wants to sign up, or that the operator names (RFC 38 rule 28) | Yes, 7 days |
   | `sign-up-taken`    | An address with a user, for which it was asked                                    | No          |
   | `new-password`     | An address with a user                                                            | Yes, 1 hour |
   | `password-changed` | The address of the user, after rule 17                                            | No          |
   | `invitation`       | Whoever was invited (RFC 66 rule 22)                                              | Yes, 7 days |
   | `proof`            | The address of a user without a password (RFC 70 rule 37)                         | Yes, 1 hour |
   | `ways-changed`     | The address of the user, after RFC 70 rule 33                                     | No          |
   | `test`             | Whoever the command names                                                         | No          |

9. A link is `core.publicUrl`, then `linkPage`, then `#` and the 43 characters, or the longer text of an invitation. What stands behind `#` is sent to no server by a browser. In development, without a `publicUrl`, it begins with `http://localhost:<port>`. Without `linkPage`, the mail has only what would stand behind `#`, and says that they are the code.
10. Nothing from a request stands in a mail, except the address, which RFC 45 rule 6 has tested. That of an invitation also has the name of a member, as RFC 66 rule 23 makes it harmless.
11. Each mail has `Auto-Submitted: auto-generated`, so that no program answers it.

### Sending

12. A mail is sent after the transaction and after the answer (RFC 45 rule 13). It is no job: a job would have to keep the link, and only its hash may be stored. A job also belongs to a workspace, and whoever signs up has none yet. A command that sends one waits for it, and says how it went. Only `invitation` is a job (RFC 66 rule 20): its link is computed, and it has a workspace. Rules 12 and 13 do not hold for it.
13. It is tried once. If it fails, it is lost, and the person asks again. A new link replaces the old one, so nothing is left over.
14. At most 10 mails of a process are on their way at the same time, and at most 1,000 wait. One more is not sent, with the reason `too_many`. Each has a connection of its own. A mail that is not handed over 30 seconds after its turn came is given up, and its connection is closed.
15. When the app stops, it waits up to 10 seconds for these mails, within the 40 seconds of RFC 11 rule 18. The others are lost, with the reason `stopped`.

### A new password

16. `/.auth/new-password` takes `address`, and answers `sent` for every address, also with `core.signUp` `false`. It looks for the user and writes a link of the kind `new-password`, in one transaction and for an unknown address too. That link is given to nobody, and an unknown address gets no mail. A link of this kind counts for one hour.
17. `/.auth/finish` with such a link looks first whether it counts, then has the provider make the hash, and then does this in one transaction: use the link, replace the hash, take every service away from the user (RFC 70 rule 39), delete all their sign-ins, make a new one. The rest is as in RFC 45 rules 10, 11, 17 and 20.
18. A sign-in that is just being made with the old password does not outlive this. The transaction that adds a sign-in after a password was tested first locks the row in `sys_user_password` (`FOR UPDATE`) and compares the hash with the one that was tested. If it is another one, the answer is `auth.failed`. Rule 17 replaces the hash before it deletes the sign-ins.
19. `AuthProvider` gets a third function, `hash`. It gets the password and no store. `@scope/auth-better` takes `hashPassword` of the library for it.

### How it went

20. The log gets `mail.sent` or `mail.not_sent`, with the name of the mail and, for the second, a reason of this list. Address, link, text and the answer of the server never stand there. The error of the library is thrown away, because its text can hold the address.

    | Reason          | When                                                          |
    | --------------- | ------------------------------------------------------------- |
    | `not_reached`   | No connection, no answer in time, or it broke off             |
    | `not_encrypted` | Rule 5: `STARTTLS` failed or is not there                     |
    | `not_trusted`   | Rule 6: the certificate                                       |
    | `login_refused` | The server does not take the user and the password            |
    | `refused`       | The server does not take the sender, the receiver or the mail |
    | `too_many`      | Rule 14                                                       |
    | `stopped`       | Rule 15                                                       |

21. The state (RFC 30 rule 32) has a part `mail`, if rule 3 would warn or `mailHost` is set. It is `problem` without an account, and from a mail that failed with one of the first four reasons until the next one is handed over. It has the reason. `refused` changes nothing there: a stranger could cause it with an address that does not exist. In development it is `ok`, and says "shown here".
22. `mail test <address>` is a new command. It sends the mail `test` with the settings of the app, also in development, loads no code of the app or a plugin, and says "handed over" or `mail.not_sent` with the reason. Without `mailHost` it is `settings.not_set_up`. In both cases the exit code is 1. The password is never shown.

### A mail that cannot be delivered

23. The mail server reports it to the sender of the envelope (`MAIL FROM`), often with the whole mail and so with the link. That sender is `mailReturn` and never `mailFrom`, which many people may read, such as a help desk. `mailReturn` stands in no line of the mail that the app writes.
24. The app also asks for no such report, and otherwise for the headers alone (`NOTIFY=NEVER` and `RET=HDRS` of RFC 3461). That helps only with servers that know this. So rule 23 holds with every server.
25. `mail test` says each time to which address such reports go, and that only operators may read its mailbox. If `mailReturn` and `mailFrom` are the same, small and capital letters aside, it says so, and the start gives the warning `mail.return_is_sender`.

## Tables and types

No new table. `sys_link.kind` gets the value `new-password`. The rights of RFC 45 rule 39 are enough.

```ts
// mail, a new package in core. It imports contracts, and nodemailer
export type MailText =
  | { readonly mail: "sign-up" | "new-password"; readonly to: string; readonly link: string }
  | { readonly mail: "sign-up-taken" | "password-changed" | "test"; readonly to: string };
export type NotSent =
  | "not_reached" | "not_encrypted" | "not_trusted" | "login_refused" | "refused" | "too_many" | "stopped";
export type Sent = { readonly ok: true } | { readonly ok: false; readonly reason: NotSent };
export interface MailOptions {
  readonly account: MailAccount | "show";
  readonly name: string;
  /** Rule 9, up to and with the `#`. `undefined`: only the code. */
  readonly page?: string;
  readonly show: (text: string) => void;
}
export interface MailAccount {
  readonly host: string;
  readonly port: number;
  readonly from: string;
  readonly returnTo: string; // rule 23
  readonly login?: { readonly user: string; readonly password: { reveal(): string } };
}
export function openMail(options: MailOptions): Mail;
export interface Mail {
  /** Never rejects. */
  send(text: MailText): Promise<Sent>;
  close(signal: AbortSignal): Promise<void>;
}

// contracts
export interface AuthProvider {
  // signUp and signIn as before
  hash(ctx: PluginContext, call: { readonly password: string }): Promise<string>;
}

// control-plane and http: AccountMail is MailText. `for` of `lookAt` is "sign-up" | "new-password"
askForNewPassword(address: string): Promise<Outcome<{ readonly mail?: AccountMail }>>;
// `finish` also gives `mail`, for `password-changed`
```

```
packages/core/mail/src/                    index.ts  open-mail.ts  texts.ts  reasons.ts
packages/core/control-plane/src/accounts/  new-password.ts
```

`runtime` opens `mail` and gives `send` to `openServer` as `sendMail`.

## Errors

| Code                    | When                                         | What to do                                                   |
| ----------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| `settings.missing`      | Rule 2, at the start                         | Set the one that is named                                    |
| `settings.not_set_up`   | Rule 3 in production, rule 22                | The operator sets `core.mailHost`, and what rule 2 names     |
| `mail.not_set_up`       | Rule 3, a warning                            | The same                                                     |
| `mail.return_is_sender` | Rule 25, a warning                           | Name a mailbox in `core.mailReturn` that only operators read |
| `mail.not_sent`         | Rule 20 in the log, rule 22                  | By its reason. `mail test` shows whether it works again      |
| `auth.failed`           | Rules 17 and 18                              | Ask for a new link, or sign in with the new password         |
| `input.invalid`         | Rules 16 and 17, as in RFC 45 rules 6 and 17 | The fields are named                                         |

## Security and tenancy

- **Whether somebody has an account** is told by no answer. With and without one, the same is read and written, and the mail goes out after the answer.
- **Who can use a link:** whoever reads the mailbox. The mail server of the operator sees it too, because it passes the mail on. So can whoever reads the mailbox of `mailReturn`, when a mail comes back: somebody could ask for a new password for a person who has left, and find the link there. Rules 23 to 25 keep that to the operators.
- **A false address of the app:** the link comes from `core.publicUrl`, never from `Host` (S-059.5).
- **More receivers or lines in a mail:** the address has no space, comma or line break by RFC 45 rule 6, and `mailName` has no control character. The library writes both so that they stay one value.
- **A stranger who asks again and again** can fill a mailbox and replace a link. The five mails in an hour, and one in an hour for `sign-up-taken`, are counted by RFC 52. Until it is built, RFC 45 rule 1 stays, and nobody else can reach these addresses.
- **Workspaces:** these mails belong to none. A suspended one stops nobody's new password.
- **A crash** between the transaction and the mail loses the mail. After rule 17, the password is changed and only the notice is missing.

## Not yet

- Mail of an app or a plugin, over the same account, from a job and in its own words (S-046), and the account of a workspace (S-048).
- The first person of an app (S-059.1): they can have a user before their address was proven. That design has to keep rule 16 from sending a link there.
- Other languages, a look with HTML, a changed address, and the second proof that a new password still asks for.

## What we did not choose, and why

| Instead                                                     | Why not                                                                                                                      |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A capability that a plugin fills                            | Nobody could sign up before a plugin was chosen, and rules 5 and 6 would hang on each plugin. It can come for mail of an app |
| A job for each mail                                         | It would keep the link in readable form, or need a second way to lock it, for a mail that the person can ask for again       |
| Trying again after some minutes                             | The person has asked again by then, and the older mail would arrive with a link that no longer counts                        |
| Not starting without a mail account                         | Only a database and files are required (OPS-02). An app with tokens alone needs no mail                                      |
| Our own code for SMTP                                       | Encryption that begins later, signing in and the form of a mail are easy to get wrong. The library needs no other package    |
| Sending in development when a host is set                   | A copy of real settings would write to real people                                                                           |
| An empty sender in the envelope, so that nothing comes back | Many mail servers refuse it from an account, or take the mail for spam                                                       |
| A mail "you have no account" for rule 16                    | The app would write to strangers whenever somebody types their address                                                       |

## How to test it

With a small mail server in the test, on both databases where a table is touched:

- **The way:** `STARTTLS` missing, refused, with a certificate of nobody and one for another name, each also with `NODE_TLS_REJECT_UNAUTHORIZED=0`. The server writes down what it got unencrypted: nothing but `EHLO` and `STARTTLS`. The same from the beginning on 465. Without encryption on `localhost`, and refused for each other host, also with `allowUnencrypted`. More text unencrypted right after the `220` for `STARTTLS` counts for nothing.
- **What comes back:** the sender of the envelope is `mailReturn`, with a server that knows RFC 3461 and with one that does not. The two addresses alike: the warning.
- **Each reason** of rule 20, also a server that is silent, one that sends one byte each second, and one that breaks off. The address, the link and the password are looked for in the log, the state, each error and the output of the command.
- **The text:** each mail compared whole, after decoding. A name with letters outside of ASCII. The link with a `Host` that lies.
- **Limits:** the 11th and the 1,011th mail. A stop while one is on its way.
- **A new password:** an address with and without a user, both answers compared whole. The link twice, the older of two, and after an hour. 14 characters, after which the link still works.
- **At the same moment,** from two processes: signing in with the old password and rule 17, 100 times. Afterwards only the new sign-in counts. The test breaks the lock of rule 18 to show that it can fail.
- **Without an account:** the start, both addresses and the state.

**Tried so far,** with nodemailer 10.6.7 on Node.js 26.15.1 and a small server:

- With `requireTLS`, a server that refuses `STARTTLS`, a certificate of nobody and one for another name all ended the call. Unencrypted were only `EHLO` and `STARTTLS`.
- With `NODE_TLS_REJECT_UNAUTHORIZED=0`, the mail went to a server with a certificate of nobody. With `rejectUnauthorized: true` in the call it did not.
- The text of the error for a refused receiver held the address.
- A name with a line break stayed one value. An address with one, or with a comma, did not lead to a second receiver.
- With an envelope of its own, `MAIL FROM` had `mailReturn` and the line `From` had `mailFrom`. A server that knows RFC 3461 got `RET=HDRS` and `NOTIFY=NEVER`, and one that does not got neither.
- What a server sent unencrypted after its `220` had no effect: the library asked anew once it was encrypted.
- `hashPassword` of Better Auth 1.7.30 makes a hash that its `verifyPassword` accepts.

**Not tried:** a real mail server and what it sends back, rules 14, 15 and 18, and the connection being closed after 30 seconds.

## Changes to other RFCs

- **RFC 45:** rule 14 is replaced by rule 4 here. Rule 21 gets `/.auth/new-password`. Rules 20 and 32 to 34 get what rules 17 to 19 here say.
- **RFC 26:** the command `mail test`.
- **RFC 30:** the part `mail` of the state.

## Changes

None.

- 2026-12-24, rules 3 and 7: the status is that of RFC 36 rule 35, and where `localhost` leads.
- 2026-12-24, by RFC 54, rule 4: the mail is an event of the window.
- 2026-12-26, rule 1: `linkPage` has no space and no other sign that ends a link in a mail. Many programs would cut it off there.
- 2026-12-26, by RFC 38, rules 8 and 12: the operator can send the mail for signing up.
- 2026-12-26, by RFC 66, rules 8, 9 and 12: the mail of an invitation. The function that sends says whether a refusal is for good.
- 2026-12-26, by [RFC 70](./0070-signing-in-with-a-service.md), rules 8 and 17: two more mails, and a new password takes the services away.
