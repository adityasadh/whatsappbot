'use strict';

const db = require('../services/database');
const logger = require('../utils/logger');

/**
 * Process a positive reaction (✅/👍) on a bot message.
 */
async function processPositiveReaction(userId, relatedLogId) {
  try {
    await Promise.all([
      db.insertFeedbackSignal({
        userId,
        signalType: 'reaction_positive',
        relatedLogId,
        signalStrength: 0.8,
      }),
      relatedLogId
        ? db.markLogCorrected(relatedLogId, null) // was_corrected stays false; mark was_successful
        : Promise.resolve(),
    ]);
  } catch (err) {
    logger.error('processPositiveReaction failed', { userId, error: err.message });
  }
}

/**
 * Process a negative reaction (❌/👎) on a bot message.
 */
async function processNegativeReaction(userId, relatedLogId, originalIntent) {
  try {
    await Promise.all([
      db.insertFeedbackSignal({
        userId,
        signalType: 'reaction_negative',
        relatedLogId,
        originalIntent,
        signalStrength: -0.8,
      }),
      relatedLogId
        ? db.markLogCorrected(relatedLogId, 'reaction_negative')
        : Promise.resolve(),
    ]);
  } catch (err) {
    logger.error('processNegativeReaction failed', { userId, error: err.message });
  }
}

/**
 * Log an explicit correction (owner said something was wrong).
 */
async function processExplicitCorrection(userId, relatedLogId, originalIntent, correctedIntent) {
  try {
    await db.insertFeedbackSignal({
      userId,
      signalType: 'explicit_correction',
      relatedLogId,
      originalIntent,
      correctedIntent,
      signalStrength: -0.9,
    });
    if (relatedLogId) {
      await db.markLogCorrected(relatedLogId, correctedIntent);
    }
  } catch (err) {
    logger.error('processExplicitCorrection failed', { userId, error: err.message });
  }
}

/**
 * Log a button-confirmed feedback signal.
 */
async function processButtonConfirmed(userId, relatedLogId, originalIntent) {
  try {
    await db.insertFeedbackSignal({
      userId,
      signalType: 'button_confirmed',
      relatedLogId,
      originalIntent,
      signalStrength: 0.9,
    });
  } catch (err) {
    logger.error('processButtonConfirmed failed', { userId, error: err.message });
  }
}

/**
 * Log a button-rejected feedback signal.
 */
async function processButtonRejected(userId, relatedLogId, originalIntent) {
  try {
    await db.insertFeedbackSignal({
      userId,
      signalType: 'button_rejected',
      relatedLogId,
      originalIntent,
      signalStrength: -0.9,
    });
  } catch (err) {
    logger.error('processButtonRejected failed', { userId, error: err.message });
  }
}

module.exports = {
  processPositiveReaction,
  processNegativeReaction,
  processExplicitCorrection,
  processButtonConfirmed,
  processButtonRejected,
};
