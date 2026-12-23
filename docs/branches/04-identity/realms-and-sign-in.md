# Realms and sign-in

A **realm** is one user directory with its own sign-in methods, sessions and security policy. An application can run one or several, so unified and split user systems are configuration choices.

| Setup         | Realms                                   | Example                                                     |
| ------------- | ---------------------------------------- | ----------------------------------------------------------- |
| Unified       | One realm serves every audience          | A ticketing system where staff and customers share accounts |
| Split         | `staff` and `customers` realms           | A CMS with an internal admin and separate site users        |
| Strict tenant | A realm stored in the workspace database | A tenant that requires its own SSO and user records         |

```ts
export default defineAuth({
  realms: {
    staff: { store: "control-plane", methods: ["sso", "passkey"], mfa: "required" },
    customers: { store: "workspace", methods: ["password", "social"] },
  },
  audiences: {
    admin: ["staff"],
    api: ["staff", "customers"],
  },
});
```

## Rules

- An **audience** is a surface such as the admin or public API. It lists the realms it accepts, and a session from any other realm is rejected.
- The core sees only a **principal**: realm, subject, type and workspace. Policies never depend on the authentication library.
- Accounts in different realms are never linked by matching email. Linking requires proof of control of both accounts.
- Being in the `staff` realm grants nothing by itself. Access still comes from workspace membership and roles.
- Each realm has separate cookies, keys and token issuers. Member records reference a realm and subject, so roles work the same way in every setup.

## Identity records

| Record             | Stored in         | Purpose                          |
| ------------------ | ----------------- | -------------------------------- |
| `user`             | The realm’s store | Identity and sign-in methods     |
| `membership index` | Control plane     | Which workspaces a user can open |
| `member`           | Each workspace    | Local profile, roles and status  |

One user in a shared realm can belong to any number of workspaces, the system workspace, or both. Users in a workspace-stored realm cannot join other workspaces.

Content always references `member`, never `user`, so foreign keys stay inside the workspace database. The `member` record is authoritative for access, so a stale index entry cannot grant any.

## Default provider: Better Auth

Better Auth is the default for the `core.auth` capability, for passwords and sign-ins ([ADR 7](../../decisions/adr/0007-better-auth-for-passwords-and-sign-ins.md)), with one instance per shared realm and one per workspace for workspace realms. Every call goes through a guard that we own. It is MIT licensed and supports [OIDC and SAML 2.0](https://better-auth.com/docs/plugins/sso.md). [Vercel acquired it in July 2026](https://vercel.com/blog/vercel-acquires-better-auth), so it must stay replaceable.

| Better Auth handles                       | The framework keeps                                  |
| ----------------------------------------- | ---------------------------------------------------- |
| Passwords, social login, passkeys and MFA | Workspaces, members and roles                        |
| OIDC and SAML protocol work               | Mapping an SSO provider to a workspace and its roles |
| Session creation and rotation             | Audience checks and access policies                  |

Integration rules:

- Use a custom database adapter, so authentication writes follow the framework’s concurrency and retry rules.
- Generate its tables through framework migrations, not its own migration command.
- Do not use its organization plugin, because `member` is authoritative.
- Restrict SSO registration. By default, [any signed-in user can register up to 10 providers](https://better-auth.com/docs/plugins/sso.md).
- Require domain verification before an SSO provider can sign anyone in.
- End sessions when an SSO provider is removed, because Better Auth does not do this itself.
- Pin versions and patch quickly.

## Machine access

Agents, API tokens and service accounts are principals in the core, not users in a realm. Each has scopes, an expiry and one workspace. Personal tokens and agents belong to a person and never exceed that person’s access. Service accounts belong to the workspace and have their own roles.
