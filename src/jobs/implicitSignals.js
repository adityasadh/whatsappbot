'use strict';

const cron = require('node-cron');
const db = require('../services/database');
const logger = require('../utils/logger');

/**
 * Detect implicit feedback signals hourly.
 * Checks for:
 * 1. Same command sent twice within 5 minutes (implicit_repeat)
 * 2. Correction received within 2 minutes of action (immediate_correction)
 */
function startImplicitSignalsJob() {
  cron.schedule('0 * * * *', async () => {
    logger.info('Implicit signals job started');
    try {
      await detectImplicitRepeats();
    } catch (err) {
      logger.error('Implicit signals job failed', { error: err.message });
    }
  }, { timezone: 'Asia/Kolkata' });

  logger.info('Implicit signals job scheduled (hourly)');
}

async function detectImplicitRepeats() {
  // Look at conversations from the last 10 minutes for close duplicates
  const recent = await db.getRecentConversationsForImplicit(10);

  // Group by user_id
  const byUser = {};
  for (const row of recent) {
    if (!byUser[row.user_id]) byUser[row.user_id] = [];
    byUser[row.user_id].push(row);
  }

  for (const [userId, rows] of Object.entries(byUser)) {
    // Check for same intent twice within 5 minutes
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i];
        const b = rows[j];
        const diffMs = Math.abs(new Date(b.created_at) - new Date(a.created_at));
        const diffMin = diffMs / 60000;

        if (diffMin <= 5 && a.parsed_intent === b.parsed_intent && a.parsed_intent !== 'daily_summary') {
          try {
            await db.insertFeedbackSignal({
              userId,
              signalType: 'implicit_repeat',
              relatedLogId: b.id,
              originalIntent: a.parsed_intent,
              signalStrength: -0.7,
            });
            logger.info('Implicit repeat detected', { userId, intent: a.parsed_intent });
          } catch (err) {
            // May already exist — ignore
          }
        }

        // Correction within 2 minutes
        if (diffMin <= 2 && b.parsed_intent === 'correction') {
          try {
            await db.insertFeedbackSignal({
              userId,
              signalType: 'immediate_correction',
              relatedLogId: a.id,
              originalIntent: a.parsed_intent,
              signalStrength: -0.9,
            });
            logger.info('Immediate correction detected', { userId, originalIntent: a.parsed_intent });
          } catch (err) {
            // May already exist — ignore
          }
        }
      }
    }
  }
}

module.exports = { startImplicitSignalsJob };
