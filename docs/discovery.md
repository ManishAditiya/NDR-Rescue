# Discovery note: NDR rescue pilot

## The problem

About 18% of cash-on-delivery shipments fail the first attempt. The desk reaches about 35% of those customers, and usually after the courier has marked the parcel for return. So most returns are not refusals. They are customers nobody asked in time. Each return costs the brand ₹150 to ₹200, and brands are leaving over it.

**The bet:** ask every customer within 30 minutes, in their language, and put the answer in the courier's app before the next run.

## Users

| Who | What they need |
|---|---|
| Customer | Fix the delivery in two or three messages. Say STOP once and be left alone. |
| NDR desk (Fatima, 40 people) | See only the chats that need a person, with the history, and take over in one click |
| Ops head (Ritu) | Rescue rate, time to resolve, and cost per rescue that finance will accept |
| TMS team (Karan) | No double bookings, and no more than 30 requests a minute |

## Today, and what changes

| Step | Today | Pilot |
|---|---|---|
| Failure is noticed | Exported to a spreadsheet | Read from the feed every few minutes, plus the webhook |
| Customer is contacted | Phone call, about 35% reached | Chat in English, Hindi, Hinglish or Tamil, then one reminder |
| Fix is agreed | By the caller, noted by hand | Agent repeats the change and waits for a yes |
| TMS is updated | By hand, often after the return is marked | Written at once, and safe to retry |

## Success metrics

| Metric | Baseline | Week 4 target | How it is measured |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status, against brands not in the pilot |
| Re-attempt success | Not given | above 70% | Booked re-attempts that end as delivered |
| Median time to resolve | Not given | under 2 h | First message to confirmed fix |
| Contacted within 30 min | About 35% reached at any time | 95% | Attempt time to first message |
| Cost per rescue | Not given | under ₹10 | Messaging plus AI cost, divided by rescues |

Guardrails, where the target is zero: double bookings, messages after STOP, promises of money.

**What it is worth.** If the 31% is a share of failed shipments, going to 24% avoids 70 returns per 1,000. At ₹175 each that is about ₹12,000.

## In scope

Five failure reasons; four languages; re-attempt, address, prepaid, return and opt-out write-backs; one reminder and then the desk; ops console with takeover; settings per brand; cost per rescue.

## Out of scope, and why

- **The real WhatsApp Business API.** Template approval takes longer than the placement. The web chat uses the same message contract, so only the channel changes.
- **Phone lines.** The voice call runs in the browser to test the idea first.
- **Refunds, discounts, complaints.** Nobody may promise these. The agent says so and offers a person.
- **Other languages.** They go straight to the desk.

## Risks

| Risk | What we do |
|---|---|
| A retry books the parcel twice, as happened last quarter | One stored idempotency key per confirmed decision. Tested with lost responses. |
| The agent misreads and books the wrong day | It repeats the change and needs a yes. The desk can correct it on the same screen. |
| The TMS is down | The customer hears "saved, not yet confirmed". The write is retried with the same key. |
| Customer data reaches an AI provider | The AI model is off by default. When it is on, phone numbers are masked and address-like text is never sent. |
| Rescues are booked but not delivered | Track delivered re-attempts from week 1, not bookings |

## Questions for Ritu's team

1. Is the 31% RTO rate a share of all COD shipments or of failed ones? It changes the value about five times.
2. Can we get final delivery status by AWB? The sandbox does not show it, and two of the three targets depend on it.
3. Who at each brand approves returns and address changes?
4. What are the allowed messaging hours? The agent has no quiet hours yet.
