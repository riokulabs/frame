# S-108: Send invoices for many companies

Status: accepted

Decisions used: BEH-01, TEN-01, AUT-01, DAT-06, DEV-01 (Agreed); DEV-08, DEV-10 (Recommended)

**What it rests on:** nobody builds S-108.1 to S-108.6 before CON-01 in the register allows routes that an app developer writes by hand.

## Purpose

Whoever looks at a framework asks: what would my own product look like in it? A list of tickets does not answer that. So we build one real product along with the framework: a service that sends invoices, and that many companies use.

Tom is the **app developer**. He wants to write routes, services and jobs as he knows them, and never to think about whose invoice he reads. Ana does the invoices at Harbor, a company that uses his product. Ben works there too, on projects. Eve does the invoices at another company. Mia pays them: she has no account.

A **company** is a workspace. A **route** is an address with code of the app behind it. The **payment service** is a program outside that takes the money, such as Stripe.

## What the product is made of

The names of files are those that Tom would choose. The designs decide how the code in them looks.

| File                        | What is in it                                                                             | Story   | Step |
| --------------------------- | ----------------------------------------------------------------------------------------- | ------- | ---- |
| `schema/customer.json`      | Name, mail address, and the plan: `standard` or `partner`                                 | all     | 1    |
| `schema/project.json`       | Name, and its customer                                                                    | all     | 1    |
| `schema/invoice.json`       | Number, project, note, day when it is due, total, status, and to whom it went             | all     | 1    |
| `schema/invoice-line.json`  | Invoice, text, quantity, price of one                                                     | S-108.2 | 1    |
| `schema/payment.json`       | Invoice, amount, the ID at the payment service. Append-only                               | S-108.3 | 1    |
| `access/roles.ts`           | `accountant` and `worker` for people, `sender`, `payments` and `customer-page` for routes | all     | 1    |
| `routes/project-summary.ts` | What is still unpaid in a project                                                         | S-108.1 | 1    |
| `routes/send-invoice.ts`    | Sending an invoice                                                                        | S-108.2 | 1    |
| `routes/pay.ts`             | The page that a customer opens                                                            | S-108.3 | 1    |
| `routes/payments.ts`        | The message of the payment service                                                        | S-108.3 | 1    |
| `routes/invoices.ts`        | Changes to the ready-made routes for invoices                                             | S-108.4 | 1    |
| `routes/around.ts`          | Rules for many routes at once                                                             | S-108.5 | 1    |
| `services/pricing.ts`       | What a customer pays                                                                      | S-108.2 | 1    |
| `tests/`                    | Tests of all this, as Tom would write them                                                | S-108.7 | 1    |
| `events/`, `jobs/`          | The receipt, and the reminders                                                            | S-108.6 | 2    |
| `routes/live.ts`            | Changes as they happen                                                                    | S-108.6 | 2    |

**Steps:** 1 is an app's own code, 2 is work that happens later. The product goes on after that: with real sign-in and mail (3), then with an invoice as a PDF that is kept and found again (4), and at last installed from a package registry like any other app (5). Each of these gets its stories here before it is designed.

The status of an invoice goes from `draft` to `open` to `paid`. A draft or an open one can become `void`. There is no other way.

**Who may what:** `accountant` reads and changes customers, projects, invoices and lines, and can make an invoice `void`. Nobody but the route of S-108.2 makes one `open`, and nobody but that of S-108.3 makes one `paid`. `worker` reads projects and the names of customers, and may change the name of a project, and nothing else. Three roles are for no person. `sender`, for the route of S-108.2, is the only one that makes an invoice `open`; the history still names who sent it, and only an accountant may call that route. `payments`, for the message of the payment service, is the only one that writes a payment. `customer-page`, for the page that Mia opens, reads invoices and lines and changes nothing.

## Stories

### S-108.1: See where a project stands

As a member, I can see what is unpaid in a project, so that I know whom to call.

Acceptance criteria:

- Given a project at Harbor with two open invoices, a paid one and a draft, when Ana asks for its summary, then she gets its name, the number 2 and the sum of both
- Given Eve is no member at Harbor, when she asks for that summary and names her own company, then she gets the answer for a project that does not exist. If she names Harbor, it is the one for a company that does not exist
- Given Ben may read projects and no invoices, when he asks for it, then it fails with `access.denied`. He never gets the number 0
- Given an ID that is none, when anybody signed in asks, then it fails with `input.invalid`, and the code of the route has not run
- Given nobody is signed in, when the summary is asked for, then it fails with `auth.required`

### S-108.2: Send an invoice

As a member, I can send an invoice, so that the customer owes exactly what I agreed on.

Acceptance criteria:

- Given a draft with lines, when Ana sends it with a note, then it is `open`, with the note and the total of its lines. The history has one entry, which names her and the change
- Given a draft, when anybody makes it `open` in another way, such as the ready-made address of that step, a token or the command line, then it fails with `access.denied`, and nothing has changed. The same holds for `paid`
- Given a customer with the plan `partner`, when Ana sends an invoice of 10.03 euros, then the total is 8.02: 80 %, rounded to the nearest cent. With `standard` it is 10.03
- Given it was sent already, or has no line, when Ana sends it, then she is refused with a sentence that says why, and nothing has changed
- Given two people send it at the same moment, when both are done, then one succeeded and the other was refused
- Given the code of the route fails after it changed the invoice, when Ana looks, then it is a draft as before, and nobody outside heard of it
- Given Ben, when he sends an invoice, then it fails with `access.denied`. For an invoice of another company, Ana gets the answer for one that does not exist
- Given an open or paid invoice, when anybody changes its lines, its total or its customer, in any way, then it fails
- Given an invoice is sent, when that is saved, then the name and the mail address of the customer stand in the invoice itself. A project that gets another customer later, or a customer with another address, changes no invoice that was sent, and every mail about it goes to the address in the invoice
- Given Ben, when he changes the customer of a project, or anything of a customer, then it fails with `access.denied`

### S-108.3: Get paid

As a member, I can see that an invoice was paid without doing anything, so that I remind nobody who has paid.

Acceptance criteria:

- Given an open invoice, when Mia opens the link to it, without an account, then she sees the company, the number, the lines and the total, and nothing else of Harbor. She sees no note. It also opens when a mail or chat program has added something behind the `?`
- Given the link lets in whoever has it, when somebody looks for it in the app, then only an accountant of that company gets it, for one invoice at a time. It is in no list, no history and no log
- Given a link with one character changed, one to a draft or a void invoice, or one with the name of another company or of none that exists, when somebody opens it, then all get the same answer. The link cannot be worked out from the ID or the number
- Given Ana sent the link to the wrong person, when she asks for a new one, also for a paid invoice, then the old one gets that same answer at once. Ben cannot ask for one
- Given an invoice was paid 90 days ago, when somebody opens its link, then they get that same answer too. The link of an open invoice has no end by itself
- Given the payment service says that an invoice was paid in full, with a right signature, when the message comes, then there is a payment, and the invoice is `paid`. The history says that the role `payments` did it, and for no person
- Given the same message comes twice, also at the same moment, when both were answered, then there is one payment, and both answers say that it worked
- Given the signature is missing, wrong, or older than 5 minutes, when the message comes, then it is refused, nothing is saved, and the code of the route has not run
- Given a right signature, and an amount that is not the total or an invoice that is not `open`, when it comes, then the payment is kept and the status of the invoice stays
- Given a right signature and an invoice that is not in the company of the message, when it comes, then nothing is saved, and the answer is a failure. When the service sends it again, it is tried anew
- Given a right signature and a message that has nothing to do with this product, when it comes, then the answer says that it worked, and nothing is saved. Otherwise the service would repeat it for days and then stop sending
- Given the role `payments`, when the code of this route reads a customer or changes anything but an invoice and a payment, then it fails with `access.denied`
- Given the secret for the signature is not set, when the app starts, then it does not start, and the problem names the setting

### S-108.4: Change what is there already

As an app developer, I can change a ready-made route, so that I do not write all of them again.

Acceptance criteria:

- Given the ready-made route for one invoice, when I add the address of its page for the customer to the answer, then everything else in it is as before, and whoever may not read the invoice gets neither
- Given the ready-made list of invoices, when I write my own in its place, then the address has my answer alone
- Given I switch off deleting invoices, when anybody uses that address, then it fails with `request.wrong_method`, which names those that are left, and it is not in the description of the app
- Given I change, replace or switch off a route that is not there, when I check the app, then the problem names my file and the nearest route
- Given I write a route with the address of a ready-made one, and do not say that it replaces it, when I check the app, then it is a problem that names both

### S-108.5: One rule for many routes

As an app developer, I can say something once for many routes, so that I forget none.

Acceptance criteria:

- Given a rule that only owners may use what is below `/internal/`, when Ana asks for an address there, then she is refused before its code runs. A route that I add there later has the rule too
- Given a limit of 60 in a minute on them, when an owner asks a 61st time, then it fails with `limit.exceeded` and says when to come back. Another owner still gets an answer
- Given a rule that writes the time that each request took into the log, when requests succeed, are refused and fail, then each has its line, with the route and without anything that somebody typed
- Given a rule for all routes, when I check the app, then I can read for each route which rules hold, in the order in which they run

### S-108.6: Let the rest happen by itself

As a member, I can leave the receipts and reminders to the app, so that nobody is forgotten.

Acceptance criteria:

- Given an invoice becomes `paid`, when that is saved, then Mia gets one receipt. If it is not saved, she gets none
- Given the server is killed right after that, when another one runs, then the receipt still goes out
- Given the mail server is away for an hour, when it is back, then the receipt goes out. After 10 tries it stands in a list of what failed, and Tom can start it again
- Given an invoice is open 7 days after it was due, when it is 8 o'clock, then the customer gets one reminder, also if two servers run. One that was paid meanwhile gets none
- Given Ana has a project open, when a colleague sends an invoice in it, then she hears of it without asking again. Ben, who may read no invoices, hears nothing of it, and neither does Eve
- Given Ana loses her role while she listens, when the next invoice changes, then she does not hear of it

### S-108.7: Believe it

As an app developer, I can read and test the whole product, so that I can judge the framework by it.

Acceptance criteria:

- Given the smallest app, which stands beside the product: one file with one route that reads no records, without a schema file and without a database, when I start it, then it answers. The first guide begins with it
- Given a test, when it makes two companies with an accountant each and puts something else in the place of the mail or the pricing, then it needs one line for each of them, and starts no server
- Given the files, when I search them for anything that only the framework's own packages may use, then there is nothing
- Given any change to the framework, when it is checked, then the product and its tests ran with it, on both databases. If they fail, the change does not go in
- Given each address of the product, also each that Tom adds, when the test for leaks runs, then no person of one company got anything of another, or could tell that it is there
- Given the **twin**, the same product written with NestJS as its docs advise, when the requests of these stories are sent to both, then both pass. What only one of them can do is listed beside them, whichever it is
- Given both, when somebody asks how much one has to write, then a command counts the lines and files of each, without tests, in the same way

## Limits

- **One example everywhere.** The guides, the starters and our tests of a whole app use this product, and no longer a help desk. Each moves over when its part here runs. Until then the old one stays, so that nothing is without a test.
- **Small enough for an evening:** at most 600 lines without tests after step 2, a first value. What does not fit is not shown.
- **Written as Tom would.** If something needs a trick, that is a mistake of the framework and becomes an issue. The trick does not go into the product.
- **The status changes only along its way,** also in a route written by hand (BEH-01).
- **The number** is given with the draft, for each company from 1. A draft that is deleted leaves a gap. Whoever may have none voids it. A number that comes only with sending is not there yet.
- **A mail can go out twice** if a server is killed between sending it and writing that down. It is never lost.
- **The payment service** in the tests is made up, and signs as Stripe describes it in public. No account and no network is needed.
- **Mails** go to a stand-in until step 3. **People** come from the test or from signing in during development until then.
- **The price is fixed when it is sent.** A plan that changes later changes no open invoice.
- **The 90 days** of a link are a first value.
- **It is an example.** It says so on its first page, and that nobody should send real invoices with it.

## Both databases

The product runs on both with the same results. The twin runs on PostgreSQL alone.

## Not included

- Taxes, several currencies in one invoice, paying in parts, and money that goes back: they differ from country to country and show nothing new.
- Screens, but for the page that Mia opens.
- How a company opens its workspace by itself (S-093). Tests and a command make the companies.
- How the code of a route, a service or a rule is written: that is for the RFCs.

## Open questions

None.
