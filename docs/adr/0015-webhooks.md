# 15. Write events with the change, and derive the signing secrets

Date: 2026-12-28. Status: accepted.

## Context

Other systems want to know when an import has finished or a new number was published, without asking all the time. The receivers belong to customers: they are sometimes down or slow, and their addresses are typed in by people we do not control.

## Options considered

For creating an event:

1. **Send it after the commit.** If the process stops in between, the event is lost and nobody knows.
2. **Send it before the commit.** A receiver then hears of a change that may be rolled back.
3. **Write it to a table in the transaction of the change**, and let a job deliver it.

For the signing secret:

1. **Store it as it is.** A copy of the database then lets anyone forge messages.
2. **Store it encrypted** with a key from the environment.
3. **Derive it** from a key in the environment and the endpoint's id, and store nothing.

For the signature: a format of our own, or the [Standard Webhooks](https://www.standardwebhooks.com) specification, for which receivers can use an existing library.

## Decision

Option 3 for both, and the specification for the signature.

- **At least once, in any order.** A worker that stops between sending and saving sends the message again. Its `webhook-id` stays the same, also when somebody replays it, so a receiver can recognise a repeat.
- **Events hold identifiers and counts.** The receiver reads the rest through the API, with a key that has a scope. A message that ends up in the wrong place shows no customer data.
- **Seven attempts within about 31 hours**, then the delivery counts as failed. Every attempt is in the log, and an administrator can send the message again.
- **Workers of their own.** Each worker names the kinds of job it takes, so a receiver that takes ten seconds to answer cannot hold up an import.
- **Only the public internet can be reached.** The check looks at the address of the connection itself. Checking the name beforehand is not enough, because its owner can answer differently the second time. Redirects are not followed, and the content of an answer is not read.
- At most 10 endpoints per tenant, because every event is written once for each of them while it is published.

## Consequences

- Nobody can look a secret up again, but it can be derived for as long as the key exists. **A new `PLIMSOLL_WEBHOOK_KEY` changes the secrets of all endpoints at once.** There is no gradual change of keys. To renew the secret of one endpoint, add it again and remove the old one.
- An endpoint that never answers is not switched off by itself.
- Deliveries are kept without limit. Nothing deletes old ones yet.
- A few dead receivers can keep all three webhook workers waiting for ten seconds at a time. That delays the messages of others, but nothing else.
