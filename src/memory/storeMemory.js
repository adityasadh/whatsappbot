'use strict';

const db = require('../services/database');
const logger = require('../utils/logger');

/**
 * Process new_vocabulary_detected from NLU response.
 * Stores entries in store_memory at confidence 0.5.
 * Returns list of inserted phrases for follow-up confirmation.
 */
async function processNewVocabulary(userId, newVocabularyDetected) {
  if (!newVocabularyDetected) return [];

  const entries = Array.isArray(newVocabularyDetected)
    ? newVocabularyDetected
    : [newVocabularyDetected];

  const inserted = [];
  for (const entry of entries) {
    if (!entry.phrase || !entry.likely_means) continue;
    try {
      await db.upsertStoreMemory(userId, {
        memoryType: 'vocabulary',
        keyPhrase: entry.phrase,
        resolvedValue: entry.likely_means,
        confidence: 0.5,
      });
      inserted.push(entry);
    } catch (err) {
      logger.error('Failed to insert store memory', { userId, phrase: entry.phrase, error: err.message });
    }
  }
  return inserted;
}

/**
 * Build the soft vocabulary confirmation note appended to low-stakes responses.
 * Returns a string to append, or empty string if nothing to confirm.
 */
function buildVocabConfirmationNote(insertedVocabulary) {
  if (!insertedVocabulary.length) return '';
  const phrases = insertedVocabulary
    .map(v => `'${v.phrase}' — ${v.likely_means}`)
    .join(', ');
  return `\n\n(${phrases} samjha, sahi hai? 👍/👎)`;
}

/**
 * Build the explicit confirmation question for high-stakes vocabulary.
 * Returns a string to ask the owner before executing the action.
 */
function buildVocabConfirmationQuestion(insertedVocabulary) {
  if (!insertedVocabulary.length) return null;
  const first = insertedVocabulary[0];
  return `'${first.phrase}' — ${first.likely_means} hai na? Confirm karo toh note kar lun.`;
}

/**
 * Mark a vocabulary entry as confirmed (positive reaction).
 */
async function confirmVocabulary(userId, keyPhrase) {
  const memories = await db.getStoreMemory(userId);
  const mem = memories.find(m => m.key_phrase.toLowerCase() === keyPhrase.toLowerCase());
  if (mem) {
    await db.incrementMemoryConfirmed(mem.id);
  }
}

/**
 * Mark a vocabulary entry as corrected (negative reaction).
 */
async function correctVocabulary(userId, keyPhrase) {
  const memories = await db.getStoreMemory(userId);
  const mem = memories.find(m => m.key_phrase.toLowerCase() === keyPhrase.toLowerCase());
  if (mem) {
    await db.incrementMemoryCorrected(mem.id);
  }
}

/**
 * Update store memory after a successful interaction that used known entries.
 * memoryResolutions: [{ memoryId }] from contextBuilder.resolveLocalMemory
 */
async function updateAfterSuccess(memoryResolutions) {
  for (const r of memoryResolutions) {
    try {
      await db.incrementMemoryConfirmed(r.memoryId);
    } catch (err) {
      logger.error('Failed to increment memory confirmed', { memoryId: r.memoryId, error: err.message });
    }
  }
}

module.exports = {
  processNewVocabulary,
  buildVocabConfirmationNote,
  buildVocabConfirmationQuestion,
  confirmVocabulary,
  correctVocabulary,
  updateAfterSuccess,
};
