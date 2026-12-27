# Walkthrough notes

## Demo, about 5 minutes

1. Open `/ops` and press **New test chat**: address issue, Hinglish. It creates a real failure in the sandbox.
2. Open **Customer view**. Send `House 42, near Shiv Mandir, Lake Road, 400013`, then `kal shaam`, then `haan`.
3. Back in the console, show the timeline and **Sent to the TMS**: the address first, then the slot.
4. On another chat, press **Take over** and reply. Show that the agent stays silent. Press **Return to agent**.
5. Send `STOP`. Show that the reply box and desk actions are gone.
6. Press **Voice call** with the customer view open.
7. Show **Performance** for cost per rescue, and **Brands** to switch off an action.

## Role-play: "Your agent booked the wrong day"

> "Ritu, the parcel for this customer was booked for Tuesday and they wanted Monday. That is our error, and the customer has a corrected slot now.
>
> Here is the chat. The agent asked 'Tuesday, evening, is this correct?' and the customer said yes. So the booking matches the confirmation, but we misread the first message.
>
> The courier did not get it twice. There is one write for each decision, and you can see both on this timeline.
>
> I have searched for other chats with the same wording and the desk is calling those customers. This message is now a test case, so the same mistake cannot ship again. I will send you the count today."

Say what happened, whether it was contained, how many others, and what changes. Do not start with the technology. Only say the parts that are true for the case you are given.

## Trade-offs we chose

| Chose | Over | Because |
|---|---|---|
| Rules, with an optional AI fallback | An AI model on every message | Testable, instant, no customer data leaves, about zero cost |
| A confirmation step | Fewer messages | A wrong booking costs ₹175 and trust |
| One reminder | More follow-ups | Ritu asked for it, and more would risk spam reports |
| Web chat | WhatsApp Business API | Template approval would take most of the placement |
| Polling plus webhook | Webhook only | Karan said it drops events |
| Desk queue for unclear cases | The agent guessing | A person is slower but does not book the wrong thing |

## Week 1 of a real rollout

Start with one brand and one city, with the desk reading every chat.

1. **Contacted within 30 minutes**: does the pipe work?
2. **Reply rate by language and reason**: are the first messages right?
3. **Wrong-write rate**: read 50 booked chats a day by hand. This decides whether to expand.
4. **Handoffs by reason**: what should the agent learn next?
5. **Opt-out rate by first message**: are we annoying people?
6. **Delivered re-attempts**: a booking that is not delivered is not a rescue.

Stop the rollout for any double booking, any message after STOP, or a wrong-write rate above 2%.

## Story for finance

Messaging is assumed at ₹0.15 a conversation. On the 300 samples that comes to about ₹0.25 per rescue, against ₹175 for a return. Desk time and hosting are not in that number. If someone asks for the real one, add the desk minutes for the chats that were handed over.
