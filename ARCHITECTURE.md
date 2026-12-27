# Architecture and decisions

```mermaid
flowchart LR
  TMS[Dellivery TMS]
  subgraph App[Next.js app]
    W[Worker: feed, outreach, reminders, retries]
    H[Webhook]
    A[Agent: read, decide, reply]
    B[Write-back with stored keys]
    C[TMS client: limiter, retries, paging]
  end
  DB[(Postgres)]
  CU[Customer chat and voice]
  OPS[Ops console]
  EV[Eval hooks]
  TMS -->|poll| W
  TMS -->|event| H
  H --> W
  W --> A
  CU <--> A
  EV <--> A
  A --> B
  OPS --> B
  B --> C --> TMS
  A <--> DB
  OPS <--> DB
```

## One customer message, step by step

1. Take the conversation lock, save the message, ignore it if it was sent twice.
2. STOP is checked before anything else, even when a person has the chat or the TMS is down.
3. Rules read the message: language, day, slot, address parts and intent. If they cannot, and an AI key is set, a model returns labels only.
4. The agent builds a proposal and repeats it to the customer.
5. A clear yes stores the write and its key, then calls the TMS.
6. The customer is told "done" only after the TMS accepts.

## Decisions

**Rules first, AI model optional.** The messages are short and the actions are few. Rules answer in milliseconds, cost nothing, and give the same result every time. A model is only a fallback reader. It never writes to customers, so it cannot promise a discount.

**Fixed replies.** Every sentence a customer can receive is in `lib/agent/replies.ts`, in four languages, so legal and brands can review it.

**Confirm before writing.** It costs one more message. It prevents most wrong bookings, and gives the desk something to point to in a dispute.

**One idempotency key per decision.** The key is `ndr-rescue:{conversation}:{sequence}:{action}` and is saved before the call. The TMS replays its first answer for a reused key *even if the body is different*. A key made from the AWB would silently drop a customer's change of mind. A key made from the payload breaks when a customer goes A, B, A.

**Address before slot.** When both change, the address is written first, so the courier never sees a new slot on an old address.

**The last page first.** New failures are added to the end of the feed, about 40 pages in. The worker reads the last page every run and sweeps the rest slowly.

**The rate limit is shared through Postgres.** Serverless instances share no memory. Background work may use 20 of the 30 requests a minute, so a customer in a chat never waits behind a sync.

**Outreach to old failures is capped.** The sandbox starts with about 2,000 old failures. Only 40 of the old ones are messaged (`BACKLOG_OUTREACH_CAP`). Fresh failures are never capped.

## What we learned about the TMS

| Observed | Handled by |
|---|---|
| `per_page` above 50 is ignored | Paging by the returned total |
| Closing a failure moves later rows to earlier pages | The slow full sweep |
| Address and prepaid writes leave the NDR open with no slot | The agent asks for a day afterwards |
| A re-attempt is accepted even after a return is confirmed | The agent blocks it and calls the desk |
| Writes after opt-out return 409 | Treated as final, never retried |
| About 5 to 7% of calls return 500 | Retries with backoff and jitter |

## Security and privacy

- Phone numbers are masked in the console. Logs drop phone numbers, addresses, names and keys.
- TMS keys are encrypted at rest (AES-256-GCM).
- The console needs a password in production and stays locked if none is set.
- The webhook body is not trusted. It only names a shipment, which we fetch with our own key.
- Customer chat links hold a random 128-bit id and no personal data. Anyone with the link can open the chat, so production should add an expiry.
- **Voice:** in Chrome, speech recognition runs on Google's servers. Before real customers use voice, replace it with an approved provider. Typing on the call screen avoids it.

## Runbook

| Symptom | Check | Do |
|---|---|---|
| Console shows "TMS writes pending" | `/api/health`, then the TMS status | Nothing. The worker retries with the same keys. |
| No new chats | "TMS synced at" time in the console | Run the Worker action on GitHub, or open the console, which also runs the sync |
| A write was rejected | The chat's timeline shows the TMS code | Fix it with the desk actions |
| Customer got a wrong slot | Timeline and chat | Book the right slot from the desk. The new decision replaces the old one. |
| Stop all outreach | n/a | Remove `TMS_API_KEY` and redeploy. Open chats keep working. |

## Known limits

- Rules cover four languages. Unusual phrasing goes to the desk after three misses.
- No quiet hours yet.
- "Rescued" means a fix is in the TMS. The sandbox does not report final delivery.
- The console has one shared password, not one login per person.
