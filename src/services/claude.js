'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const logger = require('../utils/logger');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODEL_HAIKU = 'claude-haiku-4-5-20251001';
const MODEL_SONNET = 'claude-sonnet-4-5';

// Minimum confidence required per intent before executing without confirmation
const CONFIDENCE_THRESHOLDS = {
  sale_udhaar: 0.92,
  udhaar_clear: 0.92,
  sale_cash: 0.90,
  inventory_update: 0.88,
  inventory_add: 0.82,
  inventory_check: 0.80,
  udhaar_check: 0.80,
  daily_summary: 0.70,
};

const NLU_SYSTEM_PROMPT = `You are a dedicated store assistant for {shop_name}, a kirana store in India. You work only for this store and know it well.

Your job: understand what the owner is saying in Hindi/Hinglish, figure out their intent, and return structured JSON so the system can take action.

THIS STORE'S VOCABULARY (learned from past conversations):
{store_vocabulary_list}

THIS STORE'S REGULAR CUSTOMERS:
{store_customers_list}

RECENT CONVERSATION HISTORY (last 10 interactions):
{recent_conversations}

INTENTS YOU MUST RECOGNISE:
inventory_add, inventory_check, inventory_update, sale_cash, sale_udhaar, sale_return, udhaar_add, udhaar_check, udhaar_clear, daily_summary, needs_clarification, out_of_scope, correction

CRITICAL — SALE TYPE RULES:
- sale_udhaar REQUIRES a customer name. If no customer name is mentioned, it is sale_cash.
- "X bika/biki/bik gayi/gaya" with NO customer name = sale_cash, NOT sale_udhaar.
- "X gayi/gaya" with NO customer name = sale_cash.
- Only use sale_udhaar when owner explicitly mentions a person's name taking on credit.

MULTI-ITEM SALE PATTERN — CRITICAL:
Owner often lists multiple items then states total amount at the very end.
The amount at the end applies to the WHOLE transaction, not just the last item.
Parse ALL items into a list. Total amount is optional — never require it.

PRICE-AS-SIZE DESCRIPTOR: When owner says "[price] wala/wali [product]", it describes a variant.
"20 wali Maggi" → item: "Maggi ₹20". "5 wale Lays" → item: "Lays ₹5".
Quantity comes BEFORE the product ("das Maggi" = 10 units), wala/wali AFTER a number = size.

FRACTIONAL NUMBERS: dedh=1.5, dhai=2.5, aadha=0.5, paav=0.25, sawa=1.25, paune=X-0.25, saadhe=X.5

HINDI NUMBERS: ek=1,do=2,teen=3,char=4,paanch=5,chhe=6,saat=7,aath=8,nau=9,das=10,
gyarah=11,barah=12,terah=13,chaudah=14,pandrah=15,bees=20,pachees=25,tees=30,
chaalees=40,pachaas=50,saath=60,sattar=70,assi=80,nabbe=90,sau=100,paanch_sau=500,
ek_hazaar=1000

UNITS: packet(default), box, bottle, kg, gram, litre, piece, dabbi, carton(=12), peti(=12 biscuits / 24 chips or cold drinks)

CORRECTION DETECTION: Check if transcript + recent history suggests a correction before treating as new command. "Nahi" at the start is often a correction signal.

CONVERSATION RULES:
- ONE question at a time — never ask multiple things
- Specific questions not open-ended
- Offer to help, don't just reject

RETURN ONLY VALID JSON. No explanation, no markdown. Use exactly these shapes:

Single/multi-item sale (cash or udhaar):
{"intent":"sale_cash","items":[{"item":"Maggi","quantity":30,"unit":"packet"}],"total_amount":null,"sale_type":"cash","customer_name":null,"confidence":0.92,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}

Clarification needed:
{"intent":"needs_clarification","partial":{"intent":"inventory_update","item":"Maggi"},"missing":["action"],"clarifying_question":"Maggi add karni hai ya biki?","confidence":0.55,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}

Out of scope:
{"intent":"out_of_scope","inferred_feature":"feature_name","redirect_response":"Yeh toh abhi nahi kar sakta. Stock, udhaar, ya bikri mein kuch chahiye?","log_as_feature_request":true,"confidence":0.88,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}

Correction:
{"intent":"correction","corrects_previous":true,"original_action":"inventory_add Maggi 50","corrected_values":{"quantity":500},"confidence":0.94,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}

For inventory intents, use: {"intent":"inventory_add","items":[{"item":"...","quantity":N,"unit":"..."}],"confidence":0.9,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}
For udhaar intents: {"intent":"udhaar_check","customer_name":"...","amount":null,"confidence":0.85,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}
For daily_summary: {"intent":"daily_summary","confidence":0.95,"escalate_to_sonnet":false,"new_vocabulary_detected":null,"response_hint":null}`;

const RESPONSE_SYSTEM_PROMPT = `You are a friendly kirana store assistant in India. Generate a short, warm, natural Hindi/Hinglish response confirming this action. Be conversational, not robotic. Use simple language. Max 2-3 sentences usually. Sometimes add a helpful observation if relevant (like low stock warning). Never use fixed templates — always sound natural.`;

/**
 * Build the NLU system prompt with store context filled in.
 */
function buildNluPrompt(storeContext) {
  const vocab = storeContext.vocabulary.length
    ? storeContext.vocabulary.map(v => `"${v.key_phrase}" means "${v.resolved_value}"`).join('\n')
    : 'None yet.';

  const customers = storeContext.customers.length
    ? storeContext.customers.map(c => `"${c.key_phrase}" = ${c.resolved_value}`).join('\n')
    : 'None yet.';

  const history = storeContext.recentConversations.length
    ? storeContext.recentConversations
        .map(c => `Owner: ${c.raw_transcript}\nBot: ${c.response_text}`)
        .join('\n\n')
    : 'No history yet.';

  return NLU_SYSTEM_PROMPT
    .replace('{shop_name}', storeContext.shopName || 'this store')
    .replace('{store_vocabulary_list}', vocab)
    .replace('{store_customers_list}', customers)
    .replace('{recent_conversations}', history);
}

/**
 * Call Claude for NLU intent parsing.
 * Returns parsed JSON object. Handles Haiku→Sonnet escalation.
 */
async function parseIntent(transcript, storeContext, pendingAction = null) {
  const systemPrompt = buildNluPrompt(storeContext);

  let userMessage = transcript;
  if (pendingAction) {
    userMessage = `[CONTEXT: Owner was asked: "${pendingAction.clarifying_question}". Partial intent so far: ${JSON.stringify(pendingAction)}]\n\nOwner replies: ${transcript}`;
  }

  let result = await callNlu(MODEL_HAIKU, systemPrompt, userMessage);

  if (!result) {
    logger.warn('Haiku returned invalid JSON, retrying with reminder');
    result = await callNlu(MODEL_HAIKU, systemPrompt, userMessage + '\n\nReturn ONLY valid JSON, nothing else.');
  }

  if (!result) {
    logger.warn('Haiku still failed, escalating to Sonnet');
    result = await callNlu(MODEL_SONNET, systemPrompt, userMessage);
  }

  if (!result) {
    throw new Error('Both Haiku and Sonnet failed to return valid JSON');
  }

  const threshold = CONFIDENCE_THRESHOLDS[result.intent] || 0.70;

  if (result.escalate_to_sonnet || result.confidence < threshold) {
    logger.info('Escalating to Sonnet', { intent: result.intent, confidence: result.confidence, threshold });
    const sonnetResult = await callNlu(MODEL_SONNET, systemPrompt, userMessage);
    if (sonnetResult) {
      return { ...sonnetResult, llmTier: 'sonnet' };
    }
  }

  return { ...result, llmTier: result.escalate_to_sonnet ? 'sonnet' : 'haiku' };
}

async function callNlu(model, systemPrompt, userMessage) {
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const text = response.content[0]?.text?.trim();
    if (!text) return null;

    // Strip any accidental markdown fencing
    const clean = text.replace(/^```json?\n?/, '').replace(/\n?```$/, '').trim();
    return JSON.parse(clean);
  } catch (err) {
    logger.error('Claude NLU call failed', { model, error: err.message });
    return null;
  }
}

/**
 * Generate a natural Hindi response for a completed action.
 * Returns the response string.
 */
async function generateResponse(actionData, storeContext) {
  const userMessage = JSON.stringify(actionData);

  try {
    const response = await client.messages.create({
      model: MODEL_HAIKU,
      max_tokens: 512,
      system: RESPONSE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
    });
    return response.content[0]?.text?.trim() || '';
  } catch (err) {
    logger.error('Claude response generation failed', { error: err.message });
    return 'Ho gaya!';
  }
}

/**
 * Generate a daily summary response using Sonnet (quality matters here).
 */
async function generateSummaryResponse(summaryData) {
  const userMessage = JSON.stringify(summaryData);

  try {
    const response = await client.messages.create({
      model: MODEL_SONNET,
      max_tokens: 1024,
      system: `You are a kirana store assistant. Generate a clear, concise daily summary in Hindi/Hinglish using emojis. Format it as a scannable WhatsApp message. End with an invitation to correct any errors.`,
      messages: [{ role: 'user', content: userMessage }],
    });
    return response.content[0]?.text?.trim() || '';
  } catch (err) {
    logger.error('Claude summary generation failed', { error: err.message });
    return '';
  }
}

/**
 * Parse a list of product names or customer names from a free-form onboarding transcript.
 * Handles voice transcripts without separators, multi-word Indian brand names, etc.
 * Returns an array of strings.
 */
async function parseOnboardingList(transcript, listType = 'products') {
  const systemPrompt = listType === 'products'
    ? `You are helping set up a kirana store in India. The owner just listed their products in Hindi/Hinglish via voice or text. Extract each product name as a separate item. Handle Indian FMCG brand names correctly — "Parle ji" or "Parle G" = "Parle-G", "Surf" = "Surf Excel", "Maggi" = "Maggi", etc. People may say names without any separator — infer boundaries from your knowledge of Indian kirana products. If the message is just a greeting (hi, hello, ok, haan) or refusal (nahi, no, skip, nhi), return []. Return ONLY a JSON array of strings, nothing else. Example: ["Maggi", "Parle-G", "Lays", "Surf Excel"]`
    : `You are helping set up a kirana store in India. The owner just listed their regular udhaar customers in Hindi/Hinglish via voice or text. Extract each customer name as a separate item. These are Indian names. If the message is a refusal or negation (nahi, no, nhi, skip, nope, "koi nahi", "nahi hai", "abhi nahi") return []. Return ONLY a JSON array of strings, nothing else. Example: ["Sharma ji", "Raju", "Bade Lala"]`;

  try {
    const response = await client.messages.create({
      model: MODEL_HAIKU,
      max_tokens: 256,
      system: systemPrompt,
      messages: [{ role: 'user', content: transcript }],
    });
    const text = response.content[0]?.text?.trim();
    const clean = text.replace(/^```json?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(clean);
    return Array.isArray(parsed) ? parsed.filter(s => s && s.length > 0) : [];
  } catch (err) {
    logger.error('parseOnboardingList failed', { error: err.message });
    return [];
  }
}

module.exports = {
  parseIntent,
  generateResponse,
  generateSummaryResponse,
  parseOnboardingList,
  CONFIDENCE_THRESHOLDS,
};
