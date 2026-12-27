# Introduction

Rioku Frame is a TypeScript framework for the server side of business apps: many customers, records in a database, roles, and work that goes on in the background. You write routes, services and jobs. Transactions, rights, history and retries are already there, on PostgreSQL or MariaDB.

```ts
import { route } from "@unpublished/sdk";

export const hello = route("GET /hello/:name", {
  from: "anyone",
  handle: ({ params }) => ({ message: `Hello ${params.name}!` }),
});
```

> There is no release on npm and no license yet, so you can try it, but not build a product on it. [What is not there yet](./not-there-yet.md) has all the gaps, and [Getting started](./getting-started.md) shows how to run it today. The names `@unpublished/…` and `fw-dev` will change with the first release.

## Why another framework

NestJS and Express leave the hard part of a business app to you. Every route has to check the role, limit each query to the right customer, open a transaction, write the audit log and hand work to a queue. Forget one of these in one route, and you have a leak or a lost mail.

Here they are part of the framework, so there is nothing to forget:

| You need                                 | You write                                 | The framework does                                               |
| ---------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------- |
| Each customer sees only their own data   | Nothing                                   | Every query is limited to the company of the caller              |
| Roles, down to single records and fields | `allow("invoice.read")` in a role         | `data` finds only what the caller may see, in lists and sums too |
| All or nothing                           | `writes: ["invoice"]` in a route          | One transaction. An error saves nothing                          |
| Who changed what, and when               | Nothing                                   | A history of each record                                         |
| A mail after a payment, never lost       | `later(sendReceipt, { invoice })`         | The job is saved in the same transaction, and retried            |
| Work each morning, on several servers    | `every("day at 08:00", …)`                | One run for each company, however many servers there are         |
| CRUD over REST                           | A file that describes the data            | Addresses to list, read, create, change, delete and restore      |
| Checked input                            | `body: { due: date({ required: true }) }` | A 422 that names each wrong field, and types in your editor      |

## The same app here and in NestJS

One route: an accountant marks an invoice as paid. It has to be an invoice of their own company, and only one that is still open.

### Rioku Frame

The data:

```json title="schema/invoice.json"
{
  "format": 1,
  "id": "col_invoice",
  "name": "invoice",
  "plural": "invoices",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_invoice_customer",
      "name": "customer",
      "type": "string",
      "max": 120,
      "required": true,
      "personal": true
    },
    { "id": "fld_invoice_total", "name": "total", "type": "money", "required": true, "personal": false },
    {
      "id": "fld_invoice_status",
      "name": "status",
      "type": "enum",
      "options": ["open", "paid"],
      "default": "open",
      "personal": false
    }
  ]
}
```

The `id` of a field never changes. So you can rename the field later, and the framework knows that its data stays. `personal` says whether it is about a person: such a value never stands in an address or a log.

The role:

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.settle")],
});
```

The right to settle is enough: `invoice.update` is not in the list, so the accountant can change an invoice only in this way.

The route:

```ts title="routes/settle.ts"
import { id, refuse, route } from "@unpublished/sdk";

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  action: "invoice.settle",
  writes: ["invoice"],
  async handle({ params, data }) {
    const { status } = await data.invoice.get(params.invoice, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(params.invoice, { status: "paid" });
  },
});
```

### NestJS

The same with TypeORM: an entity in place of the schema, a guard in place of the role, and a controller, a service and a module in place of the route. The sign-in is left out: `JwtAuthGuard` is a guard of your own that puts the user on the request.

```ts title="nestjs/src/invoices/invoice.entity.ts"
import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity()
export class Invoice {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column("uuid")
  companyId: string;

  @Column()
  customer: string;

  @Column("numeric", { precision: 19, scale: 4 })
  total: string;

  @Column({ default: "open" })
  status: "open" | "paid";
}
```

```ts title="nestjs/src/auth/roles.guard.ts"
import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";

export const Roles = Reflector.createDecorator<string[]>();

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.get(Roles, context.getHandler());
    const { user } = context.switchToHttp().getRequest();
    return !roles || roles.some((role) => user.roles.includes(role));
  }
}
```

```ts title="nestjs/src/invoices/invoices.service.ts"
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Invoice } from "./invoice.entity.js";

@Injectable()
export class InvoicesService {
  constructor(private dataSource: DataSource) {}

  async settle(id: string, companyId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const invoice = await manager.findOne(Invoice, {
        where: { id, companyId },
        lock: { mode: "pessimistic_write" },
      });
      if (!invoice) {
        throw new NotFoundException();
      }
      if (invoice.status === "paid") {
        throw new ConflictException("This invoice is paid already.");
      }
      invoice.status = "paid";
      await manager.save(invoice);
    });
  }
}
```

```ts title="nestjs/src/invoices/invoices.controller.ts"
import { Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { Roles, RolesGuard } from "../auth/roles.guard.js";
import { InvoicesService } from "./invoices.service.js";

@Controller("invoices")
@UseGuards(JwtAuthGuard, RolesGuard)
export class InvoicesController {
  constructor(private invoices: InvoicesService) {}

  @Post(":id/settle")
  @Roles(["accountant"])
  @HttpCode(204)
  settle(@Param("id", ParseUUIDPipe) id: string, @Req() request: { user: { companyId: string } }) {
    return this.invoices.settle(id, request.user.companyId);
  }
}
```

```ts title="nestjs/src/invoices/invoices.module.ts"
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Invoice } from "./invoice.entity.js";
import { InvoicesController } from "./invoices.controller.js";
import { InvoicesService } from "./invoices.service.js";

@Module({
  imports: [TypeOrmModule.forFeature([Invoice])],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class InvoicesModule {}
```

Both answer 204, 404 for an invoice of somebody else, and 409 for one that is paid. Ours also writes down who settled it, and a client that sends the same request twice with an `Idempotency-Key` gets the first answer again.

## How it differs from NestJS

|                 | NestJS                                              | Rioku Frame                                                                      |
| --------------- | --------------------------------------------------- | -------------------------------------------------------------------------------- |
| Structure       | Modules, controllers and providers, with decorators | Functions that files export. A file in `routes/` or `jobs/` is found by itself   |
| Shared code     | Providers, injected by a constructor                | Services, asked for with `use(pricing)`                                          |
| Database        | You choose: TypeORM, Prisma, Drizzle, MongoDB       | PostgreSQL or MariaDB, through `data`. You write no SQL                          |
| Rights          | Guards that you write                               | Roles that hold in every query                                                   |
| Validation      | Pipes with a schema or with classes                 | Field types such as `date()`, or a schema that follows Standard Schema, as Zod's |
| Transactions    | You open them                                       | Each route with `writes` is one                                                  |
| Queues          | BullMQ with Redis                                   | Jobs in your database. No Redis                                                  |
| Many customers  | You add a condition to each query                   | Built in                                                                         |
| HTTP server     | Express, Fastify or Node.js                         | Its own                                                                          |
| Other protocols | GraphQL, WebSockets, gRPC, Kafka and more           | HTTP with JSON                                                                   |

**Take NestJS** if you need one of the other protocols, another database, or something that runs in production today.

**Take Rioku Frame** if your app is mostly records, rights and work that follows from them.

## Next

- [Getting started](./getting-started.md): from nothing to an app with data, a route and a test
- [Routes](./core/routes.md)
- [Jobs](./core/jobs.md)
