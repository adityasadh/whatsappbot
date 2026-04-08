'use strict';

require('dotenv').config();

const express = require('express');
const db = require('./services/database');
const whatsapp = require('./services/whatsapp');
const sarvam = require('./services/sarvam');
const claude = require('./services/claude');
const { convertOggToMp3 } = require('./utils/audio');
const { detectYesNo, detectCorrectionSignal } = require('./utils/hindi');
const { buildStoreContext, resolveLocalMemory, applyMemoryResolutions } = require('./conversation/contextBuilder');
const { STATES, resetToIdle, setClarifying, setAwaitingConfirmation } = require('./conversation/stateManager');
const { isLimitExceeded, FAILED_MESSAGE, buildConfirmationMessage } = require('./conversation/clarificationEngine');
const { processNewVocabulary, buildVocabConfirmationNote, buildVocabConfirmationQuestion, updateAfterSuccess } = require('./memory/storeMemory');
const { processPositiveReaction, processNegativeReaction } = require('./memory/feedbackProcessor');
const inventoryHandler = require('./handlers/inventory');
const salesHandler = require('./handlers/sales');
const udhaarHandler = require('./handlers/udhaar');
const summaryHandler = require('./handlers/summary');
const correctionHandler = require('./handlers/correction');
const onboardingHandler = require('./handlers/onboarding');
const { startEveningSummaryJob } = require('./jobs/eveningSummary');
const { startWeeklyCheckinJob } = require('./jobs/weeklyCheckin');
const { startImplicitSignalsJob } = require('./jobs/implicitSignals');
const { startVocabularyPromotionJob } = require('./jobs/vocabularyPromotion');
const logger = require('./utils/logger');

const app = express();
app.use(express.json());

// ─── Error messages (only hard-coded strings allowed) ────────────────────────
const ERRORS = {
  stt_failed: 'Awaaz clearly nahi aayi. Dobara bhejein.',
  unknown_intent_3: 'Samajh nahi aaya 3 baar. Text mein likhein?',
  db_error: 'Technical issue. 2 minute mein try karein.',
  audio_error: 'Audio mein problem aayi. Text mein try karein?',
};

// ─── Webhook verification ────────────────────────────────────────────────────
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.META_WEBHOOK_VERIFY_TOKEN) {
    logger.info('Webhook verified');
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

// ─── Incoming messages ───────────────────────────────────────────────────────
app.post('/webhook', (req, res) => {
  // CRITICAL: return 200 immediately, process async
  res.sendStatus(200);

  const body = req.body;
  if (body.object !== 'whatsapp_business_account') return;

  const entry = body.entry?.[0];
  const changes = entry?.changes?.[0];
  const value = changes?.value;
  const messages = value?.messages;

  if (!messages?.length) return;

  for (const message of messages) {
    processMessage(message, value).catch(err => {
      logger.error('Unhandled error in processMessage', { error: err.message, stack: err.stack });
    });
  }
});

// ─── Main message processing pipeline ───────────────────────────────────────
async function processMessage(message, value) {
  const from = message.from; // owner's WhatsApp number
  const messageType = message.type;

  logger.info('Processing message', { from, type: messageType });

  try {
    // ── Step 1: Normalise to transcript ──────────────────────────────────────
    let transcript = null;
    let inputMethod = messageType;

    if (messageType === 'reaction') {
      await handleReaction(from, message);
      return;
    }

    if (messageType === 'text') {
      transcript = message.text?.body;
      inputMethod = 'text';
    } else if (messageType === 'audio') {
      transcript = await handleAudio(from, message);
      if (!transcript) return; // error already sent
      inputMethod = 'voice';
    } else if (messageType === 'interactive') {
      transcript = extractInteractiveSelection(message);
      inputMethod = 'interactive';
    } else {
      logger.info('Unsupported message type, ignoring', { type: messageType });
      return;
    }

    if (!transcript?.trim()) return;

    // ── Step 2: Get or create user ────────────────────────────────────────────
    let user = await db.getUserByPhone(from);

    if (!user) {
      user = await db.createUser(from);
      await onboardingHandler.startOnboarding(user);
      return; // Don't process first message as command
    }

    // ── Step 3: Check conversation state ─────────────────────────────────────
    const state = user.conversation_state;

    if (state === STATES.ONBOARDING) {
      const result = await onboardingHandler.handleOnboardingMessage(user, transcript);
      await whatsapp.sendText(from, result.responseText);
      return;
    }

    if (state === STATES.AWAITING_CONFIRMATION) {
      await handleAwaitingConfirmation(user, from, transcript, inputMethod);
      return;
    }

    // ── Step 4: Full NLU pipeline ─────────────────────────────────────────────
    await runNluPipeline(user, from, transcript, inputMethod, state);

  } catch (err) {
    logger.error('processMessage failed', { from, error: err.message, stack: err.stack });
    try {
      await whatsapp.sendText(from, ERRORS.db_error);
    } catch (_) {}
  }
}

// ─── Audio handling ───────────────────────────────────────────────────────────
async function handleAudio(from, message) {
  try {
    const mediaId = message.audio?.id;
    if (!mediaId) throw new Error('No media_id in audio message');

    const mediaUrl = await whatsapp.getMediaUrl(mediaId);
    const oggBuffer = await whatsapp.downloadMedia(mediaUrl);
    const mp3Buffer = await convertOggToMp3(oggBuffer);
    const transcript = await sarvam.transcribeAudio(mp3Buffer);
    return transcript;
  } catch (err) {
    logger.error('Audio processing failed', { from, error: err.message });
    await whatsapp.sendText(from, ERRORS.stt_failed);
    return null;
  }
}

// ─── Interactive message selection extraction ─────────────────────────────────
function extractInteractiveSelection(message) {
  const interactive = message.interactive;
  if (interactive?.type === 'button_reply') {
    return interactive.button_reply?.title || interactive.button_reply?.id || '';
  }
  if (interactive?.type === 'list_reply') {
    return interactive.list_reply?.title || interactive.list_reply?.id || '';
  }
  return '';
}

// ─── Reaction handling ────────────────────────────────────────────────────────
async function handleReaction(from, message) {
  const reaction = message.reaction;
  const emoji = reaction?.emoji;
  const messageId = reaction?.message_id;

  const user = await db.getUserByPhone(from);
  if (!user) return;

  // Find the log entry for this message (if we stored wa_message_id — best effort)
  const relatedLog = messageId ? await db.getConversationByMessageId(messageId) : null;
  const relatedLogId = relatedLog?.id || null;
  const originalIntent = relatedLog?.parsed_intent || null;

  const POSITIVE_EMOJIS = ['✅', '👍', '👍🏽', '👍🏿', '❤️', '🙏'];
  const NEGATIVE_EMOJIS = ['❌', '👎', '👎🏽', '👎🏿', '😡'];

  if (POSITIVE_EMOJIS.includes(emoji)) {
    await processPositiveReaction(user.id, relatedLogId);
  } else if (NEGATIVE_EMOJIS.includes(emoji)) {
    await processNegativeReaction(user.id, relatedLogId, originalIntent);
    await whatsapp.sendText(from, 'Galat tha? Sahi kya hona chahiye tha?');
    await setClarifying(user.id, { type: 'reaction_correction', relatedLogId, originalIntent, clarifying_question: 'Sahi kya hona chahiye tha?' }, user.clarification_count || 0);
  }
}

// ─── Awaiting confirmation state handler ─────────────────────────────────────
async function handleAwaitingConfirmation(user, from, transcript, inputMethod) {
  const signal = detectYesNo(transcript);
  const pending = user.pending_action;

  if (signal === 'yes') {
    // Execute the pending action
    await processPositiveReaction(user.id, null);
    if (pending?.confirmed_action) {
      // Re-route to appropriate handler with the stored pending action
      const storeContext = await buildStoreContext(user);
      const result = await executeAction(user, pending.confirmed_action, storeContext);
      if (result.responseText) await whatsapp.sendText(from, result.responseText);
    } else {
      await whatsapp.sendText(from, 'Ho gaya!');
    }
    await resetToIdle(user.id);
  } else if (signal === 'no') {
    await setClarifying(user.id, { ...pending, clarifying_question: 'Toh sahi kya hai?' }, user.clarification_count || 0);
    await whatsapp.sendText(from, 'Toh sahi kya hai?');
  } else {
    // Treat as new input in clarifying context
    await runNluPipeline(user, from, transcript, inputMethod, STATES.CLARIFYING);
  }
}

// ─── Full NLU pipeline ────────────────────────────────────────────────────────
async function runNluPipeline(user, from, transcript, inputMethod, state) {
  // ── Local memory check (₹0, before any LLM) ──────────────────────────────
  const memoryResolutions = await resolveLocalMemory(user.id, transcript);
  const enrichedTranscript = applyMemoryResolutions(transcript, memoryResolutions);
  const llmTierFromMemory = memoryResolutions.length > 0 ? 'local_memory' : null;

  // ── Build store context ───────────────────────────────────────────────────
  const storeContext = await buildStoreContext(user);

  // ── NLU: parse intent ─────────────────────────────────────────────────────
  const pendingAction = state === STATES.CLARIFYING ? user.pending_action : null;

  let parsed;
  try {
    parsed = await claude.parseIntent(enrichedTranscript, storeContext, pendingAction);
  } catch (err) {
    logger.error('NLU parse failed', { userId: user.id, error: err.message });
    await whatsapp.sendText(from, ERRORS.db_error);
    return;
  }

  const llmTier = llmTierFromMemory || parsed.llmTier || 'haiku';
  const confidence = parsed.confidence || 0;
  const intent = parsed.intent;

  // ── Clarification limit check ─────────────────────────────────────────────
  if (intent === 'needs_clarification') {
    if (isLimitExceeded(user.clarification_count || 0)) {
      await whatsapp.sendText(from, FAILED_MESSAGE);
      await db.insertFeedbackSignal({ userId: user.id, signalType: 'clarification_failed', signalStrength: -0.8 });
      await resetToIdle(user.id);
      await db.logConversation({
        userId: user.id, inputMethod, rawTranscript: transcript,
        parsedIntent: 'clarification_failed', parsedJson: parsed, confidenceScore: confidence,
        llmTierUsed: llmTier, responseText: FAILED_MESSAGE, wasSuccessful: false,
      });
      return;
    }

    const question = parsed.clarifying_question;
    await setClarifying(user.id, { ...parsed, clarifying_question: question }, user.clarification_count || 0);
    await whatsapp.sendText(from, question);
    await db.logConversation({
      userId: user.id, inputMethod, rawTranscript: transcript,
      parsedIntent: intent, parsedJson: parsed, confidenceScore: confidence,
      llmTierUsed: llmTier, responseText: question, wasSuccessful: false,
    });
    return;
  }

  // ── Handle new vocabulary detection ──────────────────────────────────────
  const HIGH_STAKES = ['sale_cash', 'sale_udhaar', 'udhaar_add', 'udhaar_clear'];
  const insertedVocab = await processNewVocabulary(user.id, parsed.new_vocabulary_detected);

  if (insertedVocab.length > 0 && HIGH_STAKES.includes(intent)) {
    // Must confirm vocabulary before executing high-stakes action
    const question = buildVocabConfirmationQuestion(insertedVocab);
    await setAwaitingConfirmation(user.id, { confirmed_action: parsed, clarifying_question: question });
    await whatsapp.sendText(from, question);
    await db.logConversation({
      userId: user.id, inputMethod, rawTranscript: transcript,
      parsedIntent: intent, parsedJson: parsed, confidenceScore: confidence,
      llmTierUsed: llmTier, responseText: question, wasSuccessful: false,
    });
    return;
  }

  // ── Confidence threshold check ────────────────────────────────────────────
  const threshold = claude.CONFIDENCE_THRESHOLDS[intent] || 0.70;
  const needsConfirmation = confidence < threshold;

  if (needsConfirmation && !['needs_clarification', 'out_of_scope', 'correction'].includes(intent)) {
    const desc = buildActionDescription(parsed);
    const msg = buildConfirmationMessage(`${desc}\n\nSahi hai?`);
    await setAwaitingConfirmation(user.id, { confirmed_action: parsed });
    await whatsapp.sendButtons(from, msg.bodyText, msg.buttons);
    await db.logConversation({
      userId: user.id, inputMethod, rawTranscript: transcript,
      parsedIntent: intent, parsedJson: parsed, confidenceScore: confidence,
      llmTierUsed: llmTier, responseText: msg.bodyText, wasSuccessful: false,
    });
    return;
  }

  // ── Execute action ────────────────────────────────────────────────────────
  const result = await executeAction(user, parsed, storeContext);

  // ── Append soft vocabulary confirmation note (low-stakes) ─────────────────
  let finalResponse = result.responseText || '';
  if (insertedVocab.length > 0 && !HIGH_STAKES.includes(intent)) {
    finalResponse += buildVocabConfirmationNote(insertedVocab);
  }

  // ── Low stock alert append ────────────────────────────────────────────────
  if (result.lowStockAlerts?.length) {
    const alerts = result.lowStockAlerts
      .map(a => `⚠️ ${a.item} ka stock kam ho raha hai — sirf ${a.quantity} bache hain.`)
      .join('\n');
    finalResponse += '\n\n' + alerts;
  }

  // ── Send response ──────────────────────────────────────────────────────────
  if (finalResponse) {
    await whatsapp.sendText(from, finalResponse);
  }

  // ── Update store memory for used entries ──────────────────────────────────
  if (result.wasSuccessful && memoryResolutions.length) {
    await updateAfterSuccess(memoryResolutions);
  }

  // ── Log conversation ──────────────────────────────────────────────────────
  await db.logConversation({
    userId: user.id,
    inputMethod,
    rawTranscript: transcript,
    parsedIntent: intent,
    parsedJson: parsed,
    confidenceScore: confidence,
    llmTierUsed: llmTier,
    responseText: finalResponse,
    wasSuccessful: result.wasSuccessful,
  });

  // ── Schedule proactive confirmation for borderline confidence actions ──────
  const justAboveThreshold = confidence >= threshold && confidence < threshold + 0.05;
  if (justAboveThreshold && result.wasSuccessful) {
    const in2Hours = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    await db.insertScheduledFeedback({
      userId: user.id,
      relatedLogId: null,
      scheduledFor: in2Hours,
      triggerReason: 'low_confidence_action',
    });
  }
}

// ─── Route intent to handler ──────────────────────────────────────────────────
async function executeAction(user, parsed, storeContext) {
  const intent = parsed.intent;

  try {
    switch (intent) {
      case 'inventory_add':
        return await inventoryHandler.handleInventoryAdd(user, parsed, storeContext);
      case 'inventory_check':
        return await inventoryHandler.handleInventoryCheck(user, parsed, storeContext);
      case 'inventory_update':
        return await inventoryHandler.handleInventoryUpdate(user, parsed, storeContext);
      case 'sale_cash':
      case 'sale_udhaar':
        return await salesHandler.handleSale(user, parsed, storeContext);
      case 'sale_return':
        return await salesHandler.handleSaleReturn(user, parsed, storeContext);
      case 'udhaar_add':
        return await udhaarHandler.handleUdhaarAdd(user, parsed, storeContext);
      case 'udhaar_check':
        return await udhaarHandler.handleUdhaarCheck(user, parsed, storeContext);
      case 'udhaar_clear':
        return await udhaarHandler.handleUdhaarClear(user, parsed, storeContext);
      case 'daily_summary':
        return await summaryHandler.handleDailySummary(user, storeContext);
      case 'correction':
        return await correctionHandler.handleCorrection(user, parsed, storeContext, null);
      case 'out_of_scope':
        if (parsed.log_as_feature_request && parsed.inferred_feature) {
          await db.upsertFeatureRequest(user.id, parsed.raw_transcript || '', parsed.inferred_feature);
        }
        await resetToIdle(user.id);
        return { responseText: parsed.redirect_response || 'Yeh abhi nahi kar sakta. Stock, udhaar, ya bikri mein kuch chahiye?', wasSuccessful: false };
      default:
        await resetToIdle(user.id);
        return { responseText: 'Samajh nahi aaya. Dobara bolein?', wasSuccessful: false };
    }
  } catch (err) {
    logger.error('executeAction failed', { intent, userId: user.id, error: err.message });
    return { responseText: ERRORS.db_error, wasSuccessful: false };
  }
}

// ─── Build human-readable action description for confirmation ────────────────
function buildActionDescription(parsed) {
  const intent = parsed.intent;
  if (['sale_cash', 'sale_udhaar', 'inventory_add', 'inventory_update'].includes(intent) && parsed.items?.length) {
    const itemsStr = parsed.items.map(i => `${i.quantity} ${i.item}`).join(', ');
    const action = intent === 'inventory_add' ? 'add karna' : 'record karna';
    return `${itemsStr} ${action} hai`;
  }
  if (intent === 'udhaar_clear') return `${parsed.customer_name} ka ₹${parsed.amount} clear karna hai`;
  if (intent === 'udhaar_add') return `${parsed.customer_name} ka ₹${parsed.amount} udhaar likhna hai`;
  if (intent === 'udhaar_check') return `${parsed.customer_name} ka udhaar dekhna hai`;
  return 'Yeh action lena hai';
}

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// ─── Start server ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  logger.info('Dukaan Bot server started', { port: PORT });

  startEveningSummaryJob();
  startWeeklyCheckinJob();
  startImplicitSignalsJob();
  startVocabularyPromotionJob();
});
