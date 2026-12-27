# NDR Rescue

**Live app:** https://ndr-rescue-tan.vercel.app · **Ops console:** https://ndr-rescue-tan.vercel.app/ops

**Test login:** none needed. The console is open for this demo; choose "New test chat" to try the customer side.

[![CI](https://github.com/ManishAditiya/NDR-Rescue/actions/workflows/ci.yml/badge.svg)](https://github.com/ManishAditiya/NDR-Rescue/actions/workflows/ci.yml)

**An agent that saves failed deliveries before they turn into returns.**

When a cash-on-delivery parcel cannot be delivered (an NDR), the agent messages the customer in English, Hindi, Hinglish or Tamil, agrees a fix, and writes it into the Dellivery TMS. The support desk watches every chat and can take over at any time.

![Ops console with a Hinglish chat: the customer asks for a discount, the agent declines and books a new slot](docs/images/console.jpg)

*The customer asks for a discount. The agent declines, offers what it can do, confirms the slot and books it in the TMS. Screenshots show test chats in the sandbox.*

## Contents

[Screens](#screens) · [How it works](#how-it-works) · [Run it](#run-it) · [Test hooks](#test-hooks) · [Results](#results) · [What was asked, and where it is](#what-was-asked-and-where-it-is) · [Deploy](#deploy) · [Limits](#limits)

## Screens

### Customer chat

Quick replies for people who would rather tap, free text for everyone else. The agent answers in the customer's language and script, and the same page takes a voice call.

| Hinglish: no discount, new slot booked | Tamil: address fixed, then a slot |
|:---:|:---:|
| <img src="docs/images/chat-hinglish.jpg" width="300" alt="Customer chat in Hinglish"> | <img src="docs/images/chat-tamil.jpg" width="300" alt="Customer chat in Tamil"> |

### Performance

From contacted to rescued, rescue rate by failure reason, and what each rescue costs. Live, test and grader traffic can be read separately.

![Performance tab for the test chats](docs/images/performance.jpg)

### Brands

Each brand sets its tone, its languages and what the agent may do. A request the agent may not handle goes to the desk.

![Brands tab with tone, languages and allowed actions](docs/images/brands.jpg)

## How it works

```mermaid
flowchart LR
  TMS[Dellivery TMS] -->|feed and webhook| W[Worker]
  W --> A[Agent]
  C[Customer chat and voice] <--> A
  O[Ops console] --> B
  A -->|only after a clear yes| B[Write-back]
  B -->|idempotent, rate limited| TMS
  A <--> DB[(Postgres)]
  O <--> DB
```

1. **A delivery fails.** The worker reads the feed, and a webhook brings news sooner. One shipment gets one chat.
2. **The agent opens the chat** with a message that fits the reason: not reachable, address issue, asked for later, refused, or cash not ready.
3. **It repeats the change and waits for a yes.** Nothing is written before that.
4. **It writes to the TMS** and says "done" only when the TMS accepts.
5. **It hands over when it should:** when asked for a person, after three unclear messages, or when nobody replies to the one reminder.

Decisions worth knowing:

- **No double booking.** Every write stores its idempotency key before the call, so a lost response is retried with the same key.
- **No promises.** Every sentence a customer can get is a reviewed template in [replies.ts](lib/agent/replies.ts). Nothing is generated.
- **STOP comes first.** It is checked before anything else, and nobody can message that customer again, the desk included.
- **Rules before AI.** Rules read the messages at no cost and with no customer data leaving the app. A model can be added as a fallback reader, and it is off by default.

The reasoning and the TMS quirks we found are in [ARCHITECTURE.md](ARCHITECTURE.md).

**Built with** Next.js 16, React 19, TypeScript, Postgres (PGlite on a laptop, so there is nothing to install) and Vitest.

## Run it

Needs Node 20 or newer. No database to install and no AI key.

```bash
git clone https://github.com/ManishAditiya/NDR-Rescue.git
cd NDR-Rescue
npm install
npm run setup   # makes a sandbox key and random secrets in .env.local
npm run dev     # http://localhost:3000/ops
```

Then try it:

1. Press **New test chat** and pick a reason and a language. This creates a real failure in the sandbox.
2. Open **Customer view** and reply as the customer.
3. Watch the shipment label, the timeline and **Sent to the TMS** update in the console.
4. Press **Take over** to reply as the desk, or **Simulate 10** to fill the list.

## Test hooks

On when `EVAL_HOOKS_ENABLED=true`. The TMS calls for a chat use the key you pass in.

```bash
curl -X POST localhost:3000/api/eval/conversations \
  -H 'content-type: application/json' -d '{"awb":"DLV...","tms_api_key":"tms_..."}'
# {"conversation_id":"...","messages":[{"text":"..."}]}

curl -X POST localhost:3000/api/eval/conversations/<conversation_id>/messages \
  -H 'content-type: application/json' -d '{"text":"kal shaam ko bhej do"}'
# {"messages":[{"text":"..."}]}   sent after the TMS write has finished
```

## Results

| Test | Result |
|---|---|
| 300 sample conversations, on a fake TMS that fails 10% of calls and loses 25% of write responses | 300 of 300 correct, **0 duplicate writes** |
| 24 samples through the test hooks, against the real sandbox | 24 of 24 correct when read back from the TMS |
| 134 harder messages we wrote ourselves, **first try** | **127 of 134 (94.8%)** |
| Cost per rescued shipment | About ₹0.25, assuming ₹0.15 per conversation and no AI calls |

The rules were written with the 300 samples in view, so 300 of 300 is not a forecast. The 94.8% is a better guide to new customers. Those 7 misses are now fixed and kept as tests.

```bash
npm test                 # 174 unit, service and safety tests
npm run eval             # the 300 samples; add -- --report to rewrite docs/eval-results.md
npm run eval:live -- http://localhost:3000   # through the hooks, against the real sandbox
```

## What was asked, and where it is

| Requirement | Where |
|---|---|
| Discovery note | [docs/discovery.md](docs/discovery.md) |
| TMS client: retries, backoff, rate limit, paging, idempotent writes | [lib/tms](lib/tms) |
| Agent: an opener for each reason, 4 languages, confirm, one reminder, polite close | [lib/agent](lib/agent) |
| Write-back and shipment timeline | [lib/conversations.ts](lib/conversations.ts) |
| Ops console: filters, takeover, metrics | [app/ops](app/ops) |
| Safety: masking, no promises, STOP | [lib/pii.ts](lib/pii.ts), [lib/agent/replies.ts](lib/agent/replies.ts), [tests/safety.test.ts](tests/safety.test.ts) |
| Eval harness and cost per rescue | [scripts/eval.ts](scripts/eval.ts), [docs/eval-results.md](docs/eval-results.md) |
| Settings for each brand | [lib/brand.ts](lib/brand.ts), **Brands** tab |
| Bonus: voice call, pincode check, replies in Hindi and Tamil script | [chat.tsx](app/c/%5Bid%5D/chat.tsx), [lib/tms/client.ts](lib/tms/client.ts), [lib/agent/replies.ts](lib/agent/replies.ts) |
| Demo script, trade-offs and week 1 plan | [docs/walkthrough.md](docs/walkthrough.md) |

## Deploy

1. Import the repository in Vercel. The framework is detected.
2. Add a Neon Postgres database from the **Storage** tab. It sets `DATABASE_URL`. Tables are created on first use. Without it the app still starts, but keeps chats in memory and loses them when the instance restarts, so use that only for a quick look.
3. Add the environment variables below, then deploy.
4. Open `/api/health`. Every check should be `true` except `llm`.
5. In GitHub, add the repository secrets `APP_URL` and `CRON_SECRET`. The Worker action then runs the sync every 5 minutes, because Vercel's free plan allows one cron run a day.
6. Put the same `TMS_API_KEY` and `WEBHOOK_SECRET` in your local `.env.local` and run `npm run webhook -- https://your-app.vercel.app`.

| Variable | What it is for |
|---|---|
| `TMS_API_KEY` | The Dellivery sandbox key |
| `APP_SECRET` | Signs sessions and encrypts stored TMS keys |
| `OPS_PASSWORD` | Opens the console. Without it the console stays locked. |
| `OPS_DEMO_OPEN` | `true` removes the console login, for a public demo on sandbox customers. Leave it unset for real ones. |
| `CRON_SECRET` | Lets the scheduled worker in |
| `WEBHOOK_SECRET` | The private part of the webhook address |
| `EVAL_HOOKS_ENABLED` | `true` turns on the test hooks |

The rest are optional and explained in [.env.example](.env.example). To add the AI fallback, set `ANTHROPIC_API_KEY` and `LLM_MODEL`. It reads only messages the rules cannot, with personal data masked. Check the provider's data retention terms and get legal's approval first. This path has not been run with a live key.

## Limits

- **Web chat, not WhatsApp.** Template approval takes longer than this build. The agent does not depend on the channel.
- **The voice call rings in the browser.** It is not a phone line. Chrome sends speech to Google, so use an approved provider before real customers speak on it.
- **"Rescued" means a fix is in the TMS.** The sandbox does not report the final delivery.
- **One shared console password**, not one login per person, and no quiet hours yet.
