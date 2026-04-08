'use strict';

const cron = require('node-cron');
const db = require('../services/database');
const whatsapp = require('../services/whatsapp');
const logger = require('../utils/logger');

const CHECKIN_MESSAGE = `Is hafte ka hisaab kaisa raha? 😊
Main theek kaam kar raha hoon?

Koi cheez hai jo main aur behtar kar sakta hoon?`;

/**
 * Send weekly check-in to all users every Sunday at 6:00 PM IST.
 */
function startWeeklyCheckinJob() {
  // '0 18 * * 0' = 6:00 PM every Sunday
  cron.schedule('0 18 * * 0', async () => {
    logger.info('Weekly check-in job started');
    try {
      const users = await db.getAllUsers();
      for (const user of users) {
        try {
          await whatsapp.sendText(user.whatsapp_number, CHECKIN_MESSAGE);

          // Log scheduled feedback
          await db.insertScheduledFeedback({
            userId: user.id,
            relatedLogId: null,
            scheduledFor: new Date().toISOString(),
            triggerReason: 'weekly_checkin',
          });

          logger.info('Weekly check-in sent', { userId: user.id });
        } catch (err) {
          logger.error('Weekly check-in failed for user', { userId: user.id, error: err.message });
        }
      }
    } catch (err) {
      logger.error('Weekly check-in job failed', { error: err.message });
    }
  }, { timezone: 'Asia/Kolkata' });

  logger.info('Weekly check-in job scheduled (Sunday 6:00 PM IST)');
}

module.exports = { startWeeklyCheckinJob };
