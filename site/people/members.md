# Members

A **user** is somebody with an account. A **member** is this person in one company, with their roles there. So one person can be in several companies, and may do something else in each.

## The first one

Ana has [signed up](./signing-in.md). Now let her in, on the computer where the app runs:

```sh
npx fw-dev member add --address=ana@example.com --roles=core.owner,accountant --name=Ana
```

The same command gives another role to somebody who is a member already. Their name stays as it is then, so `--name` does nothing. That is so for Ana if `APP__CORE__SIGN_UP_ROLE` has made her a member, as `create` has it for development. With [several companies](../data/companies.md), add `--workspace=acme`.

## The owner

`core.owner` is a role that every app has. It gives and takes the roles of the others, makes tokens, and changes the names of members.

**An owner sees no record of your app,** neither an invoice nor a customer. If they work with the app too, give them another role as well, as above. The last owner of a company cannot lose this role: 403 `access.last_owner`.

## Give and take roles

The page for it is yours. It sends:

```sh
curl "$APP/api/v1/core/role/give" --json '{ "member": "01a2…", "role": "accountant" }'
curl "$APP/api/v1/core/role/take" --json '{ "member": "01a2…", "role": "accountant" }'
```

- **It counts from the next request on,** on every server. Nobody has to sign in again.
- **Whoever gives a role has to have signed in within the last 10 minutes:** see [before something risky](./signing-in.md#before-something-risky). Taking one never waits for that.
- **Only a person can do both,** and no token, job or code of yours.

**Somebody else than the owner** can do it with two rights: `allow(["core.role.give", "core.member.read"])`. Without the second one, the answer is 404, because they do not see the member. They can never give more than they have themselves, not to themselves, and not to somebody who has more than they do. So a head of a team cannot make an owner.

**To shut somebody out,** take all their roles. They can still sign in, and may do nothing. Suspending a member and inviting one are [not there yet](../not-there-yet.md).

## Who is in the company

```sh
curl "$APP/api/v1/core/members"
```

It needs `allow("core.member.read")`, which owners have. A member has an `id` and a `name`, which can be empty. The address belongs to the account, and nobody else in the company sees it.

In your code, members are a collection like every other one, only to read:

```ts title="routes/team.ts"
import { route } from "@unpublished/sdk";

export const team = route("GET /team", {
  async handle({ data }) {
    const { records } = await data["core.member"].find({ sort: ["name"] });
    return records.map(({ id, name }) => ({ id, name: name ?? "No name yet" }));
  },
});
```

```ts title="access/colleague.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const colleague = defineRole("colleague", {
  grants: [
    allow("core.member.read", { fields: ["name"] }),
    allow("core.member.update", { where: ({ record, principal }) => record.id.eq(principal.member) }),
  ],
});
```

The second line lets everybody change their own name: `PATCH /api/v1/core/members/<id>` with `{ "name": "Ana" }` and the version in `If-Match`.

**Your code does not get who asks,** not even their ID. It mostly needs no such thing: `data` finds only what they may see, and a [role](./roles.md#only-some-records) can compare a field with them. An open page can [greet them](../core/routes.md#who-may-call-it) with `who`. Every record has the ID of who made it, `createdBy`, and of who changed it last, `updatedBy`.

## A relation to a member

```json
{
  "id": "fld_invoice_clerk",
  "name": "clerk",
  "type": "relation",
  "target": "core.member",
  "onDelete": "restrict",
  "personal": true
}
```

It can only be somebody of the same company.

## In a test

```ts
const ana = await company.member({ roles: ["accountant"], name: "Ana" });
await ana.run("core.role.give", { member: ben.member, role: "colleague" }); // If the roles of Ana allow it.
```

## Errors

| Status | `code`                  | When                                                     |
| ------ | ----------------------- | -------------------------------------------------------- |
| 401    | `auth.step_up_required` | The sign-in is older than 10 minutes                     |
| 403    | `access.not_held`       | They do not have themselves what they want to give       |
| 403    | `access.own_roles`      | Somebody who is no owner wants to change their own roles |
| 403    | `access.person_only`    | A program asks, and not a person                         |
| 403    | `access.last_owner`     | It would leave the company without an owner              |
| 422    | `input.invalid`         | The app has no such role                                 |

## Related

- [Roles and grants](./roles.md): what a role may do · [Several companies](../data/companies.md) · [History](../data/history.md)
- Reference: [`fw-dev member`](../reference/cli/member.md) · [Settings](../reference/settings.md)
