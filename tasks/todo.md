# Dukaan Bot — Build Plan

## Phase 1: Project Foundation
- [x] package.json + .env.example
- [x] src/utils/logger.js
- [x] src/utils/hindi.js (Hindi number parsing)
- [x] src/utils/audio.js (ffmpeg OGG→MP3)

## Phase 2: Services
- [x] src/services/database.js (all Supabase queries)
- [x] src/services/whatsapp.js (send text/buttons/lists, download media)
- [x] src/services/sarvam.js (STT)
- [x] src/services/claude.js (NLU + response gen, Haiku/Sonnet routing)

## Phase 3: Conversation Layer
- [x] src/conversation/contextBuilder.js (build store context for Claude)
- [x] src/conversation/stateManager.js (state, pending_action, clarification)
- [x] src/conversation/clarificationEngine.js (one-question-at-a-time)

## Phase 4: Memory Layer
- [x] src/memory/storeMemory.js (per-store vocabulary/customer learning)
- [x] src/memory/globalVocabulary.js (cross-store promotion)
- [x] src/memory/feedbackProcessor.js (all feedback signals)

## Phase 5: Intent Handlers
- [x] src/handlers/inventory.js
- [x] src/handlers/sales.js (multi-item, transactions+sales tables)
- [x] src/handlers/udhaar.js
- [x] src/handlers/summary.js
- [x] src/handlers/correction.js
- [x] src/handlers/onboarding.js

## Phase 6: Scheduled Jobs
- [x] src/jobs/eveningSummary.js (7pm IST daily)
- [x] src/jobs/weeklyCheckin.js (Sunday 6pm IST)
- [x] src/jobs/implicitSignals.js (hourly)
- [x] src/jobs/vocabularyPromotion.js (weekly)

## Phase 7: Entry Point + Config
- [x] src/index.js (Express server, webhook routes, message pipeline)
- [x] railway.json
- [x] README.md (full setup instructions)

## Review — All Verified
- [x] HTTP 200 returned to Meta before async processing (line 1 of POST /webhook handler)
- [x] Store memory check happens before any LLM call (runNluPipeline step order)
- [x] Confidence thresholds enforced (claude.CONFIDENCE_THRESHOLDS, checked in index.js)
- [x] conversations_log logged on every interaction path
- [x] All cron jobs use Asia/Kolkata timezone
- [x] No hard-coded Hindi business responses — all go through Claude
