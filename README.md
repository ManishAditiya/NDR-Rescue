# NDR Rescue

When a cash-on-delivery parcel cannot be delivered, this agent messages the customer within minutes, in their language, fixes the problem, and writes the fix into the Dellivery TMS. The NDR desk watches every chat and can take over.

![Ops console: a Tamil address fix, with the shipment label, timeline and desk actions](docs/console.jpg)

- **Ops console:** `/ops`
- **Customer chat:** `/c/<id>`, opened with **Customer view** in the console
- **Docs:** [discovery note](docs/discovery.md) · [architecture and decisions](docs/architecture.md) · [eval results](docs/eval-results.md) · [walkthrough](docs/walkthrough.md)

## Run it

Needs Node 20 or newer. No database to install and no AI key.

```bash
npm install
npm run setup   # makes a sandbox key and random secrets in .env.local
npm run dev     # http://localhost:3000/ops
```

In the console, press **New test chat** or **Simulate 10**.

## Test hooks

On when `EVAL_HOOKS_ENABLED=true`.

```bash
curl -X POST localhost:3000/api/eval/conversations \
  -H 'content-type: application/json' -d '{"awb":"DLV...","tms_api_key":"tms_..."}'
# {"conversation_id":"...","messages":[{"text":"..."}]}

curl -X POST localhost:3000/api/eval/conversations/<conversation_id>/messages \
  -H 'content-type: application/json' -d '{"text":"kal shaam ko bhej do"}'
# {"messages":[{"text":"..."}]}   sent after the TMS write has finished
```

The TMS calls for that chat use the key you pass in.

## What it does

| Requirement | Where |
|---|---|
| Discovery note | [docs/discovery.md](docs/discovery.md) |
| TMS client: retries, backoff, rate limit, paging, idempotent writes | [lib/tms](lib/tms) |
| Agent: an opener for each reason, 4 languages, confirm, one reminder, polite close | [lib/agent](lib/agent) |
| Write-back and shipment timeline | [lib/conversations.ts](lib/conversations.ts) |
| Ops console: filters, takeover, metrics | [app/ops](app/ops) |
| Safety: masking, no promises, STOP | [lib/pii.ts](lib/pii.ts), [lib/agent/replies.ts](lib/agent/replies.ts), [tests/safety.test.ts](tests/safety.test.ts) |
| Eval on 300 conversations, cost per rescue | [scripts/eval.ts](scripts/eval.ts) |
| Settings for each brand: tone, languages, allowed actions | **Brands** tab |
| Bonus: voice call, pincode check, replies in Hindi and Tamil script | Customer view, [lib/tms/client.ts](lib/tms/client.ts), [lib/agent/replies.ts](lib/agent/replies.ts) |

The voice call rings in the customer's browser and uses the browser's speech engine. It is not a phone line. Chrome sends speech to Google, so use an approved provider before real customers speak on it.

## How well it works

| Test | Result |
|---|---|
| 300 sample conversations, fake TMS that fails 10% of calls and loses 25% of write responses | 300 of 300 correct, 0 duplicate writes |
| 24 samples through the test hooks against the real sandbox | 24 of 24 correct when read back from the TMS |
| 134 harder messages we wrote ourselves, **first try** | **127 of 134 (94.8%)** |
| Cost per rescued shipment | About ₹0.25, assuming ₹0.15 per conversation and no AI calls |

The rules were written with the 300 samples in view, so 300 of 300 is not a forecast. The 94.8% is a better guide to new customers. Those 7 misses are now fixed and kept as tests.

```bash
npm test                 # unit, service and safety tests
npm run eval             # the 300 samples; add -- --report to rewrite docs/eval-results.md
npm run eval:live -- http://localhost:3000   # through the hooks, against the real sandbox
```

## Deploy on Vercel

1. Import the repository in Vercel. The framework is detected.
2. Add a Neon Postgres database from the **Storage** tab. It sets `DATABASE_URL`. Tables are created on first use.
3. Add the environment variables: `TMS_API_KEY`, `APP_SECRET`, `CRON_SECRET`, `WEBHOOK_SECRET`, `OPS_PASSWORD`, and `EVAL_HOOKS_ENABLED=true`. See [.env.example](.env.example).
4. Deploy, then open `/api/health`. Every check should be `true` except `llm`.
5. In GitHub, add the repository secrets `APP_URL` and `CRON_SECRET`. The Worker action then runs the sync every 5 minutes, because Vercel's free plan allows one cron run a day.
6. Put the same `TMS_API_KEY` and `WEBHOOK_SECRET` in your local `.env.local` and run `npm run webhook -- https://your-app.vercel.app`.

To add the AI fallback, set `ANTHROPIC_API_KEY` and `LLM_MODEL`. It reads only messages the rules cannot, with personal data masked. Check the provider's data retention terms and get legal's approval first. This path has not been run with a live key.
