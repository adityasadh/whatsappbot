# Dukaan Bot — Project Brief for Claude Code

This is a WhatsApp bot for Indian kirana store owners. Owners send voice notes or text in Hindi/Hinglish. The bot understands them, updates their store data, and replies in natural conversational Hindi. It learns each store's vocabulary and customers over time.

This file is the standing brief. The build prompt has the full spec. When they conflict, the build prompt wins.

---

## What This Is NOT

- Not a general assistant. It does exactly five things: inventory, sales, udhaar, daily summary, corrections.
- Not a voice bot. It receives voice but replies text only. No TTS. Ever.
- Not a dumb CRUD app. Every interaction runs through NLU and is logged as a potential training example.

---

## Hard Rules — Never Violate These

**Webhook must return HTTP 200 to Meta within 5 seconds.**
All processing is async after the 200. If you restructure the webhook handler, this constraint survives.

**Store memory check happens before any LLM call.**
Local memory hits cost ₹0. Check `store_memory` for confidence > 0.90 matches first. Only call Haiku if no match. Only call Sonnet if Haiku confidence is below threshold or `escalate_to_sonnet: true`.

**Never hard-code Hindi business responses.**
Error messages (STT fail, DB fail, etc.) can be hard-coded. Everything else — confirmations, summaries, replies — goes through Claude. Natural language > consistency for this product.

**Never execute below confidence thresholds without user confirmation.**
Thresholds by intent:
- `sale_udhaar`: 0.92
- `udhaar_clear`: 0.92
- `sale_cash`: 0.90
- `inventory_update`: 0.88
- `inventory_add`: 0.82
- `inventory_check`: 0.80
- `udhaar_check`: 0.80
- `daily_summary`: 0.70

**Never silently corrupt data.**
If unsure, ask one clarifying question. Never guess and write to DB.

**`conversations_log` is the most valuable table.**
Every row where `was_corrected = true` is a future training example. Never skip logging. Never truncate this table.

---

## LLM Tier Routing

```
User message
    → State check (clarifying / awaiting_confirmation / onboarding / idle)
    → Local memory check (store_memory, confidence > 0.90)
        → Hit: resolve entity, skip LLM
        → Miss: call Haiku
            → Haiku confident + escalate_to_sonnet: false → use Haiku
            → Haiku not confident OR escalate_to_sonnet: true → call Sonnet
```

Two Claude calls per interaction: one for NLU (parse intent), one for response generation. Same store context passed to both. This is intentional — do not merge them into one call.

---

## Conversation State Machine

States live in `users.conversation_state`:
- `idle` — normal new command
- `clarifying` — owner is answering a clarification question; load `pending_action`
- `awaiting_confirmation` — owner is responding to yes/no; check YES/NO signals
- `onboarding` — new store setup in progress

Max 3 clarification attempts per conversation. After 3, reset to idle, clear `pending_action`, log `clarification_failed`.

---

## Hindi/Hinglish Parsing — Critical Patterns

**Multi-item sales**: Owner lists items, states total at the end. Total applies to whole transaction, not just the last item. Total is always optional — never ask for it.

**Price-as-size**: "20 wali Maggi" = Maggi ₹20 variant, not 20 units of Maggi. Wala/wali after a number = size descriptor. These are separate inventory rows from the base product.

**Fractional quantities**: dedh=1.5, dhai=2.5, aadha=0.5, paav=0.25, sawa=1.25, paune=X-0.25, saadhe=X.5

**Pronoun resolution**: "uska", "woh wala", "wahi" — resolve using `recent_conversations` context (last 10 interactions).

**Correction detection**: Check if transcript + recent history suggests a correction before treating as a new command. "Nahi" at the start is often a correction signal.

---

## Tech Stack — Fixed

| Layer | Choice |
|---|---|
| Runtime | Node.js + Express |
| WhatsApp | Meta WhatsApp Cloud API (no WATI, no third-party) |
| STT | Sarvam AI — model: `saarika:v2.5`, language: `hi-IN`, mode: `codemix` |
| LLM Tier 1 | `claude-haiku-4-5-20251001` |
| LLM Tier 2 | `claude-sonnet-4-5` |
| DB | Supabase (PostgreSQL) |
| Deployment | Railway |
| Audio | ffmpeg — WhatsApp sends OGG/OPUS, Sarvam needs MP3 |

Do not substitute any of these. Do not add WATI, Twilio, or any WhatsApp middleware.

---

## Project Structure — Fixed

```
/
├── src/
│   ├── index.js
│   ├── services/         whatsapp.js, sarvam.js, claude.js, database.js
│   ├── handlers/         inventory.js, sales.js, udhaar.js, summary.js,
│   │                     correction.js, onboarding.js
│   ├── conversation/     stateManager.js, clarificationEngine.js, contextBuilder.js
│   ├── memory/           storeMemory.js, globalVocabulary.js, feedbackProcessor.js
│   ├── jobs/             eveningSummary.js, weeklyCheckin.js,
│   │                     implicitSignals.js, vocabularyPromotion.js
│   └── utils/            audio.js, logger.js, hindi.js
├── .env.example
├── package.json
└── README.md
```

Do not restructure this unless there is a compelling technical reason. If you restructure, explain why in a comment at the top of the affected file.

---

## Scheduled Jobs

All cron jobs use `Asia/Kolkata` timezone. Non-negotiable — owners are in IST.
- Evening summary: 7:00 PM IST daily
- Weekly check-in: Sunday 6:00 PM IST
- Implicit signal detection: hourly
- Vocabulary promotion: weekly

---

## Error Handling Defaults

| Failure | User message | Action |
|---|---|---|
| Sarvam STT | "Awaaz clearly nahi aayi. Dobara bhejein." | Log audio_id |
| Claude invalid JSON | Retry once with reminder, then escalate to Sonnet, then ask for text | Log raw response |
| DB failure | "Technical issue aa gayi. 2 minute mein try karein." | Log full error, never reveal DB details |
| Audio conversion | "Audio mein problem aayi. Text mein try karein?" | Log |
| Clarification loop (3+) | "Maafi chahta hoon... ek baar clearly bolein." | Reset state, log clarification_failed |
| Negative inventory | Allow, but warn owner in response | Flag in reply |

Always wrap entire message processing flow in try/catch. Never let the webhook hang.

---

## Workflow

### Planning
- Enter plan mode for any non-trivial task (3+ steps or architectural decisions)
- Write the plan to `tasks/todo.md` with checkable items before touching code
- Check in before starting implementation on anything significant
- If something goes sideways, STOP and re-plan — don't keep pushing
- Mark items complete as you go; add a review section when done

### Subagents
Use subagents for parallel or isolated tasks (e.g. researching two APIs simultaneously). Do not use them by default — this is a sequential MVP build following a tight spec. Unnecessary subagents waste tokens.

### Verification
- Never mark a task complete without proving it works
- Run the relevant flow end-to-end, check logs, demonstrate correctness
- Ask yourself: "Would a staff engineer approve this?"

### Elegance
- For non-trivial changes: pause and ask "is there a more elegant way?"
- If a fix feels hacky: step back and implement the clean solution
- Skip this for simple, obvious fixes — don't over-engineer

### Bug Fixing
- When given a bug: fix it autonomously. Don't ask for hand-holding.
- Point at logs, errors, failing tests — reason through them
- Go fix failing issues without being told twice

### Lessons
- After any correction or failed approach: update `tasks/lessons.md` before continuing
- Write it as a rule that prevents the same mistake, not just a description of what happened
- Review `tasks/lessons.md` at the start of each new session

Format for lessons entries:
```
### [date if known] — [file or area]
What went wrong: ...
What not to do: ...
What works instead: ...
```

---

## Core Principles

- **Simplicity first**: Make every change as simple as possible. Minimal code impact.
- **Minimal footprint**: Only touch what's necessary. Avoid collateral changes.
- **No silent failures**: Log everything. Never swallow errors quietly.

---

## Environment Variables

```
META_WHATSAPP_TOKEN=
META_PHONE_NUMBER_ID=
META_WEBHOOK_VERIFY_TOKEN=
SARVAM_API_KEY=
ANTHROPIC_API_KEY=
SUPABASE_URL=
SUPABASE_ANON_KEY=
```
