'use strict';

const db = require('../services/database');

/**
 * Build the full store context object passed to Claude NLU and response generation.
 * This is called once per interaction and reused for both LLM calls.
 */
async function buildStoreContext(user) {
  const [memories, recentConversations] = await Promise.all([
    db.getStoreMemory(user.id),
    db.getRecentConversations(user.id, 10),
  ]);

  const vocabulary = memories.filter(m => m.memory_type === 'vocabulary');
  const customers = memories.filter(m => m.memory_type === 'customer');
  const products = memories.filter(m => m.memory_type === 'product');

  return {
    userId: user.id,
    shopName: user.shop_name || 'My Shop',
    ownerName: user.owner_name || null,
    vocabulary,
    customers,
    products,
    allMemories: memories,
    recentConversations,
  };
}

/**
 * Check transcript against high-confidence store memory (confidence > 0.90).
 * Returns an array of { keyPhrase, resolvedValue } replacements to apply.
 * Applied BEFORE any LLM call — ₹0 cost path.
 */
async function resolveLocalMemory(userId, transcript) {
  const highConfidence = await db.getHighConfidenceMemory(userId, 0.90);
  const resolved = [];
  const lowerTranscript = transcript.toLowerCase();

  for (const mem of highConfidence) {
    if (lowerTranscript.includes(mem.key_phrase.toLowerCase())) {
      resolved.push({
        keyPhrase: mem.key_phrase,
        resolvedValue: mem.resolved_value,
        memoryId: mem.id,
      });
    }
  }

  return resolved;
}

/**
 * Apply local memory resolutions to transcript before NLU.
 * Returns { enrichedTranscript, resolutions }.
 */
function applyMemoryResolutions(transcript, resolutions) {
  let enriched = transcript;
  for (const r of resolutions) {
    enriched = enriched.replace(new RegExp(r.keyPhrase, 'gi'), r.resolvedValue);
  }
  return enriched;
}

module.exports = { buildStoreContext, resolveLocalMemory, applyMemoryResolutions };
