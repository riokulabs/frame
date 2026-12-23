# 4. Identity

Identity establishes who or what is making a request.

## Main parts

| Part                | What it covers                              |
| ------------------- | ------------------------------------------- |
| Realms              | Separate or shared user systems             |
| Users and members   | Global identity and workspace membership    |
| Sign-in             | Passwords, passkeys, social login and MFA   |
| Single sign-on      | SAML, OIDC and automatic provisioning       |
| Sessions            | Lifetime, renewal and sign-out              |
| Agents and services | Non-human identities and tokens             |
| Guests              | Anonymous visitors and limited-access links |

## Connects to

- **Authorization** receives an identity and decides what it may do.
- **Tenancy** stores membership in each workspace.
- **Trust** records sign-ins and protects credentials.

## Direction so far

- One user can belong to many workspaces, the system workspace, or both.
- Internal and external users can share one realm or be split.
- Better Auth is the provisional default and stays replaceable.

## Detail pages

- Realms and sign-in: how realms split or unify users, and what Better Auth handles
- Sessions and assurance: how sessions live, end and survive an outage
- Accounts and enterprise login: how people join, link accounts, use SSO and recover access
- Tokens, agents and guests: how machines, agents, guests and support staff get access
- Better Auth spike: what the multi-realm test proved, and the fallback
