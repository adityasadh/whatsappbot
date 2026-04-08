# Dukaan Bot

WhatsApp voice and text bot for kirana store owners in India. Owners send voice notes or text in Hindi/Hinglish. The bot understands them, updates store data, and replies in natural conversational Hindi.

---

## Setup

### 1. Meta Developer Portal

1. Go to [developers.facebook.com](https://developers.facebook.com) → Create App → Business type
2. Add **WhatsApp** product to the app
3. Under WhatsApp → API Setup:
   - Note your **Phone Number ID**
   - Generate a **permanent System User Token** (recommended over the temporary test token):
     - Business Settings → System Users → Add → Generate token with `whatsapp_business_messaging` permission
4. Under WhatsApp → Configuration:
   - Set **Webhook URL**: `https://your-railway-url.railway.app/webhook`
   - Set **Verify Token**: any string you choose (set same in `META_WEBHOOK_VERIFY_TOKEN` env var)
   - Click **Verify and Save**
   - Subscribe to the **messages** webhook field

### 2. Sarvam AI (Speech-to-Text)

1. Sign up at [dashboard.sarvam.ai](https://dashboard.sarvam.ai)
2. Create a project, copy your **API subscription key**

### 3. Anthropic

1. Get your API key from [console.anthropic.com](https://console.anthropic.com)
2. Ensure you have access to `claude-haiku-4-5-20251001` and `claude-sonnet-4-5`

### 4. Supabase

1. Create a new project at [supabase.com](https://supabase.com)
2. Go to **SQL Editor** and run the schema SQL below
3. Copy your **Project URL** and **anon public key** from Settings → API

### 5. Railway Deployment

1. Push this repo to GitHub
2. Go to [railway.app](https://railway.app) → New Project → Deploy from GitHub repo
3. Add all environment variables (see below)
4. After first deploy, copy the Railway public URL
5. Paste the URL into Meta webhook config: `https://your-app.railway.app/webhook`

---

## Environment Variables

```
META_WHATSAPP_TOKEN=        # System User Token from Meta
META_PHONE_NUMBER_ID=       # Phone Number ID from Meta
META_WEBHOOK_VERIFY_TOKEN=  # Your chosen verify token string
SARVAM_API_KEY=             # Sarvam AI subscription key
ANTHROPIC_API_KEY=          # Anthropic API key
SUPABASE_URL=               # Supabase project URL
SUPABASE_ANON_KEY=          # Supabase anon public key
```

---

## Supabase Schema SQL

Run this in the Supabase SQL Editor:

```sql
-- Users
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_number text UNIQUE NOT NULL,
  shop_name text NOT NULL DEFAULT 'My Shop',
  owner_name text,
  conversation_state text NOT NULL DEFAULT 'idle',
  pending_action jsonb DEFAULT NULL,
  clarification_count integer NOT NULL DEFAULT 0,
  onboarding_step integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

-- Inventory
CREATE TABLE inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_name text NOT NULL,
  quantity integer NOT NULL DEFAULT 0,
  unit text NOT NULL DEFAULT 'packet',
  low_stock_threshold integer NOT NULL DEFAULT 5,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_inventory_user ON inventory(user_id);

-- Transactions (one per sale event, groups all items)
CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  total_amount integer,
  sale_type text NOT NULL,
  customer_name text,
  item_count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_transactions_user ON transactions(user_id);

-- Sales (one row per item per sale)
CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_name text NOT NULL,
  quantity integer NOT NULL,
  unit text NOT NULL DEFAULT 'packet',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sales_user ON sales(user_id);
CREATE INDEX idx_sales_transaction ON sales(transaction_id);

-- Udhaar (positive = credit given, negative = payment received)
CREATE TABLE udhaar (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_name text NOT NULL,
  amount integer NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_udhaar_user ON udhaar(user_id);

-- Store Memory (per-store vocabulary, customers, patterns)
CREATE TABLE store_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  memory_type text NOT NULL,
  key_phrase text NOT NULL,
  resolved_value text NOT NULL,
  confidence float NOT NULL DEFAULT 0.5,
  times_confirmed integer NOT NULL DEFAULT 1,
  times_corrected integer NOT NULL DEFAULT 0,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_store_memory_user ON store_memory(user_id);

-- Global Vocabulary (cross-store promoted phrases)
CREATE TABLE global_vocabulary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_phrase text UNIQUE NOT NULL,
  resolved_value text NOT NULL,
  store_count integer NOT NULL DEFAULT 1,
  confidence float NOT NULL DEFAULT 0.5,
  promoted_at timestamptz NOT NULL DEFAULT now()
);

-- Conversations Log (most valuable table — every row is a training example)
CREATE TABLE conversations_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wa_message_id text,
  input_method text NOT NULL,
  raw_transcript text,
  parsed_intent text,
  parsed_json jsonb,
  confidence_score float,
  llm_tier_used text,
  response_text text,
  was_successful boolean,
  was_corrected boolean NOT NULL DEFAULT false,
  correction_transcript text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_log_user ON conversations_log(user_id);
CREATE INDEX idx_log_created ON conversations_log(created_at);

-- Feedback Signals
CREATE TABLE feedback_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal_type text NOT NULL,
  related_log_id uuid REFERENCES conversations_log(id),
  original_intent text,
  corrected_intent text,
  signal_strength float NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_feedback_user ON feedback_signals(user_id);

-- Feature Requests
CREATE TABLE feature_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raw_transcript text,
  inferred_feature text NOT NULL,
  frequency integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Scheduled Feedback
CREATE TABLE scheduled_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  related_log_id uuid REFERENCES conversations_log(id),
  scheduled_for timestamptz NOT NULL,
  trigger_reason text NOT NULL,
  sent_at timestamptz,
  response_received text
);

-- RPC for vocabulary promotion (used by vocabularyPromotion job)
CREATE OR REPLACE FUNCTION get_vocabulary_promotion_candidates()
RETURNS TABLE (
  key_phrase text,
  resolved_value text,
  store_count bigint,
  avg_confidence float
) LANGUAGE sql AS $$
  SELECT
    key_phrase,
    resolved_value,
    COUNT(DISTINCT user_id) AS store_count,
    AVG(confidence) AS avg_confidence
  FROM store_memory
  WHERE confidence > 0.90
  GROUP BY key_phrase, resolved_value
  HAVING COUNT(DISTINCT user_id) >= 10;
$$;
```

---

## Testing

1. Send a text message to your WhatsApp number: `pachaas Maggi aa gayi`
2. Check Railway logs — you should see the full pipeline
3. Check Supabase `conversations_log` table for the row
4. Verify you received a Hindi reply on WhatsApp

Voice note test:
1. Record a voice note in Hindi (e.g., "tees Parle-G biki")
2. Send to the WhatsApp number
3. Verify STT transcript in Railway logs
4. Verify inventory updated and reply received

---

## File Structure

```
src/
├── index.js                    Express server + full message pipeline
├── services/
│   ├── whatsapp.js             Send text/buttons/lists, download media
│   ├── sarvam.js               Speech-to-text (STT only)
│   ├── claude.js               NLU + response gen, Haiku/Sonnet routing
│   └── database.js             All Supabase queries
├── handlers/
│   ├── inventory.js            add/check/update
│   ├── sales.js                cash/udhaar/return (multi-item)
│   ├── udhaar.js               add/check/clear
│   ├── summary.js              daily summary
│   ├── correction.js           reverse previous actions
│   └── onboarding.js           new store setup
├── conversation/
│   ├── contextBuilder.js       Build store context for Claude
│   ├── stateManager.js         Conversation state machine
│   └── clarificationEngine.js  One-question-at-a-time logic
├── memory/
│   ├── storeMemory.js          Per-store vocabulary learning
│   ├── globalVocabulary.js     Cross-store promotion
│   └── feedbackProcessor.js    All feedback signal types
├── jobs/
│   ├── eveningSummary.js       7pm IST daily
│   ├── weeklyCheckin.js        Sunday 6pm IST
│   ├── implicitSignals.js      Hourly implicit feedback detection
│   └── vocabularyPromotion.js  Weekly global NLU update
└── utils/
    ├── audio.js                ffmpeg OGG→MP3
    ├── logger.js               Structured JSON logging
    └── hindi.js                Hindi number parsing, yes/no detection
```

---

## Architectural Decisions

**Two-table sales design (transactions + sales):** Each sale event creates one `transactions` row and N `sales` rows. This makes per-item SQL queries simple without unnesting JSON arrays.

**Two Claude calls per interaction:** NLU parsing and response generation are separate calls. This keeps concerns clean and lets us use different prompts for each. Haiku is cheap enough that this doesn't matter at MVP scale.

**Store memory check before any LLM call:** High-confidence (>0.90) store memory phrases are resolved directly, skipping the LLM entirely. This is the ₹0 cost fast path.

**Async processing after HTTP 200:** The webhook handler returns 200 immediately and processes everything async. This satisfies Meta's 5-second response requirement regardless of how long NLU/DB takes.

**No hard-coded Hindi business responses:** All confirmations, summaries, and replies go through Claude for natural language generation. Only error messages (STT fail, DB fail, etc.) are hard-coded strings.

**IST timezone for all cron jobs:** node-cron timezone option is set to `Asia/Kolkata` for all scheduled jobs. Store owners are in IST — this is non-negotiable.
