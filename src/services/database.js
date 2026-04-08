'use strict';

const { createClient } = require('@supabase/supabase-js');
const logger = require('../utils/logger');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// ─── Users ────────────────────────────────────────────────────────────────────

async function getUserByPhone(whatsappNumber) {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('whatsapp_number', whatsappNumber)
    .single();
  if (error && error.code !== 'PGRST116') throw error; // PGRST116 = not found
  return data || null;
}

async function createUser(whatsappNumber) {
  const { data, error } = await supabase
    .from('users')
    .insert({ whatsapp_number: whatsappNumber, onboarding_step: 1, conversation_state: 'onboarding' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateUser(userId, fields) {
  const { error } = await supabase
    .from('users')
    .update({ ...fields, last_active_at: new Date().toISOString() })
    .eq('id', userId);
  if (error) throw error;
}

async function getAllUsers() {
  const { data, error } = await supabase.from('users').select('id, whatsapp_number, shop_name');
  if (error) throw error;
  return data;
}

// ─── Inventory ────────────────────────────────────────────────────────────────

async function getInventoryItem(userId, itemName) {
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .ilike('item_name', itemName)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function upsertInventoryItem(userId, itemName, quantityDelta, unit = 'packet') {
  const existing = await getInventoryItem(userId, itemName);
  if (existing) {
    const newQty = existing.quantity + quantityDelta;
    const { data, error } = await supabase
      .from('inventory')
      .update({ quantity: newQty, unit, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  } else {
    const { data, error } = await supabase
      .from('inventory')
      .insert({ user_id: userId, item_name: itemName, quantity: quantityDelta, unit })
      .select()
      .single();
    if (error) throw error;
    return data;
  }
}

async function setInventoryQuantity(userId, itemName, quantity) {
  const existing = await getInventoryItem(userId, itemName);
  if (existing) {
    const { data, error } = await supabase
      .from('inventory')
      .update({ quantity, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  } else {
    const { data, error } = await supabase
      .from('inventory')
      .insert({ user_id: userId, item_name: itemName, quantity })
      .select()
      .single();
    if (error) throw error;
    return data;
  }
}

async function getLowStockItems(userId) {
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .filter('quantity', 'lte', supabase.raw('low_stock_threshold'));

  // Supabase doesn't support column comparison directly in JS client — use RPC or manual filter
  if (error) throw error;
  return data;
}

async function getLowStockItemsForUser(userId) {
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId);
  if (error) throw error;
  return (data || []).filter(i => i.quantity <= i.low_stock_threshold);
}

async function getTodayInventoryAdditions(userId) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { data, error } = await supabase
    .from('inventory')
    .select('item_name, quantity, unit')
    .eq('user_id', userId)
    .gte('updated_at', today.toISOString());
  if (error) throw error;
  return data || [];
}

// ─── Transactions + Sales ─────────────────────────────────────────────────────

async function insertTransaction(userId, { totalAmount, saleType, customerName, itemCount }) {
  const { data, error } = await supabase
    .from('transactions')
    .insert({
      user_id: userId,
      total_amount: totalAmount || null,
      sale_type: saleType,
      customer_name: customerName || null,
      item_count: itemCount,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function insertSale(userId, transactionId, { itemName, quantity, unit = 'packet' }) {
  const { data, error } = await supabase
    .from('sales')
    .insert({ user_id: userId, transaction_id: transactionId, item_name: itemName, quantity, unit })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getTodaySalesSummary(userId) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { data: transactions, error } = await supabase
    .from('transactions')
    .select('*, sales(*)')
    .eq('user_id', userId)
    .gte('created_at', today.toISOString());
  if (error) throw error;

  const cash = (transactions || []).filter(t => t.sale_type === 'cash');
  const udhaar = (transactions || []).filter(t => t.sale_type === 'udhaar');

  const cashTotal = cash.reduce((s, t) => s + (t.total_amount || 0), 0);
  const udhaarTotal = udhaar.reduce((s, t) => s + (t.total_amount || 0), 0);

  const allSales = (transactions || []).flatMap(t => t.sales || []);

  return { cashTotal, udhaarTotal, total: cashTotal + udhaarTotal, sales: allSales, transactions };
}

async function getLastSuccessfulTransaction(userId) {
  const { data, error } = await supabase
    .from('conversations_log')
    .select('*')
    .eq('user_id', userId)
    .eq('was_successful', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ─── Udhaar ───────────────────────────────────────────────────────────────────

async function insertUdhaar(userId, { customerName, amount, note }) {
  const { data, error } = await supabase
    .from('udhaar')
    .insert({ user_id: userId, customer_name: customerName, amount, note: note || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getCustomerUdhaarBalance(userId, customerName) {
  const { data, error } = await supabase
    .from('udhaar')
    .select('amount')
    .eq('user_id', userId)
    .ilike('customer_name', `%${customerName}%`);
  if (error) throw error;
  const total = (data || []).reduce((s, r) => s + r.amount, 0);
  return total;
}

async function getTodayNewUdhaar(userId) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { data, error } = await supabase
    .from('udhaar')
    .select('customer_name, amount')
    .eq('user_id', userId)
    .gte('created_at', today.toISOString())
    .gt('amount', 0);
  if (error) throw error;
  return data || [];
}

// ─── Store Memory ─────────────────────────────────────────────────────────────

async function getStoreMemory(userId) {
  const { data, error } = await supabase
    .from('store_memory')
    .select('*')
    .eq('user_id', userId);
  if (error) throw error;
  return data || [];
}

async function getHighConfidenceMemory(userId, minConfidence = 0.90) {
  const { data, error } = await supabase
    .from('store_memory')
    .select('*')
    .eq('user_id', userId)
    .gte('confidence', minConfidence);
  if (error) throw error;
  return data || [];
}

async function upsertStoreMemory(userId, { memoryType, keyPhrase, resolvedValue, confidence = 0.5 }) {
  const { data: existing } = await supabase
    .from('store_memory')
    .select('*')
    .eq('user_id', userId)
    .eq('key_phrase', keyPhrase)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from('store_memory')
      .update({ resolved_value: resolvedValue, confidence, last_seen_at: new Date().toISOString() })
      .eq('id', existing.id);
    if (error) throw error;
    return existing.id;
  } else {
    const { data, error } = await supabase
      .from('store_memory')
      .insert({
        user_id: userId,
        memory_type: memoryType,
        key_phrase: keyPhrase,
        resolved_value: resolvedValue,
        confidence,
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  }
}

async function incrementMemoryConfirmed(memoryId) {
  const { data, error } = await supabase
    .from('store_memory')
    .select('times_confirmed, times_corrected')
    .eq('id', memoryId)
    .single();
  if (error) throw error;
  const confirmed = data.times_confirmed + 1;
  const corrected = data.times_corrected;
  const confidence = confirmed / (confirmed + corrected);
  await supabase
    .from('store_memory')
    .update({ times_confirmed: confirmed, confidence, last_seen_at: new Date().toISOString() })
    .eq('id', memoryId);
}

async function incrementMemoryCorrected(memoryId) {
  const { data, error } = await supabase
    .from('store_memory')
    .select('times_confirmed, times_corrected')
    .eq('id', memoryId)
    .single();
  if (error) throw error;
  const confirmed = data.times_confirmed;
  const corrected = data.times_corrected + 1;
  const confidence = confirmed / (confirmed + corrected);
  if (confidence < 0.3) {
    await supabase.from('store_memory').delete().eq('id', memoryId);
  } else {
    await supabase
      .from('store_memory')
      .update({ times_corrected: corrected, confidence })
      .eq('id', memoryId);
  }
}

// ─── Global Vocabulary ────────────────────────────────────────────────────────

async function getGlobalVocabulary() {
  const { data, error } = await supabase.from('global_vocabulary').select('*');
  if (error) throw error;
  return data || [];
}

async function upsertGlobalVocabulary(keyPhrase, resolvedValue, storeCount, confidence) {
  const { data: existing } = await supabase
    .from('global_vocabulary')
    .select('id')
    .eq('key_phrase', keyPhrase)
    .maybeSingle();

  if (existing) {
    await supabase
      .from('global_vocabulary')
      .update({ resolved_value: resolvedValue, store_count: storeCount, confidence })
      .eq('id', existing.id);
  } else {
    await supabase
      .from('global_vocabulary')
      .insert({ key_phrase: keyPhrase, resolved_value: resolvedValue, store_count: storeCount, confidence, promoted_at: new Date().toISOString() });
  }
}

async function getStoreMemoryEligibleForPromotion() {
  // Find phrases with confidence > 0.90 seen in >= 10 distinct stores
  const { data, error } = await supabase.rpc('get_vocabulary_promotion_candidates');
  if (error) {
    // Fallback: manual query approximation — actual promotion job handles this
    logger.warn('RPC get_vocabulary_promotion_candidates not found, skipping', { error: error.message });
    return [];
  }
  return data || [];
}

// ─── Conversations Log ────────────────────────────────────────────────────────

async function logConversation({
  userId, inputMethod, rawTranscript, parsedIntent,
  parsedJson, confidenceScore, llmTierUsed, responseText, wasSuccessful,
}) {
  const { data, error } = await supabase
    .from('conversations_log')
    .insert({
      user_id: userId,
      input_method: inputMethod,
      raw_transcript: rawTranscript,
      parsed_intent: parsedIntent,
      parsed_json: parsedJson,
      confidence_score: confidenceScore,
      llm_tier_used: llmTierUsed,
      response_text: responseText,
      was_successful: wasSuccessful,
      was_corrected: false,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

async function markLogCorrected(logId, correctionTranscript) {
  await supabase
    .from('conversations_log')
    .update({ was_corrected: true, correction_transcript: correctionTranscript })
    .eq('id', logId);
}

async function getRecentConversations(userId, limit = 10) {
  const { data, error } = await supabase
    .from('conversations_log')
    .select('raw_transcript, parsed_intent, response_text, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []).reverse();
}

async function getConversationByMessageId(waMessageId) {
  const { data, error } = await supabase
    .from('conversations_log')
    .select('*')
    .eq('wa_message_id', waMessageId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ─── Feedback Signals ─────────────────────────────────────────────────────────

async function insertFeedbackSignal({ userId, signalType, relatedLogId, originalIntent, correctedIntent, signalStrength }) {
  const { error } = await supabase.from('feedback_signals').insert({
    user_id: userId,
    signal_type: signalType,
    related_log_id: relatedLogId || null,
    original_intent: originalIntent || null,
    corrected_intent: correctedIntent || null,
    signal_strength: signalStrength,
  });
  if (error) throw error;
}

async function getRecentConversationsForImplicit(sinceMinutes = 5) {
  const since = new Date(Date.now() - sinceMinutes * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('conversations_log')
    .select('user_id, parsed_intent, created_at, id')
    .gte('created_at', since)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

// ─── Feature Requests ─────────────────────────────────────────────────────────

async function upsertFeatureRequest(userId, rawTranscript, inferredFeature) {
  const { data: existing } = await supabase
    .from('feature_requests')
    .select('id, frequency')
    .eq('user_id', userId)
    .eq('inferred_feature', inferredFeature)
    .maybeSingle();

  if (existing) {
    await supabase
      .from('feature_requests')
      .update({ frequency: existing.frequency + 1 })
      .eq('id', existing.id);
  } else {
    await supabase
      .from('feature_requests')
      .insert({ user_id: userId, raw_transcript: rawTranscript, inferred_feature: inferredFeature });
  }
}

// ─── Scheduled Feedback ───────────────────────────────────────────────────────

async function insertScheduledFeedback({ userId, relatedLogId, scheduledFor, triggerReason }) {
  await supabase.from('scheduled_feedback').insert({
    user_id: userId,
    related_log_id: relatedLogId || null,
    scheduled_for: scheduledFor,
    trigger_reason: triggerReason,
  });
}

async function getDueScheduledFeedback() {
  const { data, error } = await supabase
    .from('scheduled_feedback')
    .select('*, users(whatsapp_number, shop_name)')
    .is('sent_at', null)
    .lte('scheduled_for', new Date().toISOString());
  if (error) throw error;
  return data || [];
}

async function markScheduledFeedbackSent(id) {
  await supabase
    .from('scheduled_feedback')
    .update({ sent_at: new Date().toISOString() })
    .eq('id', id);
}

module.exports = {
  getUserByPhone, createUser, updateUser, getAllUsers,
  getInventoryItem, upsertInventoryItem, setInventoryQuantity,
  getLowStockItemsForUser, getTodayInventoryAdditions,
  insertTransaction, insertSale, getTodaySalesSummary, getLastSuccessfulTransaction,
  insertUdhaar, getCustomerUdhaarBalance, getTodayNewUdhaar,
  getStoreMemory, getHighConfidenceMemory, upsertStoreMemory,
  incrementMemoryConfirmed, incrementMemoryCorrected,
  getGlobalVocabulary, upsertGlobalVocabulary, getStoreMemoryEligibleForPromotion,
  logConversation, markLogCorrected, getRecentConversations, getConversationByMessageId,
  insertFeedbackSignal, getRecentConversationsForImplicit,
  upsertFeatureRequest,
  insertScheduledFeedback, getDueScheduledFeedback, markScheduledFeedbackSent,
};
