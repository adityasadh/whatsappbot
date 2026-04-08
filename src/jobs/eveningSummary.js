'use strict';

const cron = require('node-cron');
const db = require('../services/database');
const whatsapp = require('../services/whatsapp');
const { buildEveningSummary } = require('../handlers/summary');
const logger = require('../utils/logger');

/**
 * Send evening summary to all active users at 7:00 PM IST daily.
 */
function startEveningSummaryJob() {
  // '0 19 * * *' = 7:00 PM every day, Asia/Kolkata timezone
  cron.schedule('0 19 * * *', async () => {
    logger.info('Evening summary job started');
    try {
      const users = await db.getAllUsers();
      for (const user of users) {
        try {
          const message = await buildEveningSummary(user);
          await whatsapp.sendText(user.whatsapp_number, message);
          logger.info('Evening summary sent', { userId: user.id });
        } catch (err) {
          logger.error('Evening summary failed for user', { userId: user.id, error: err.message });
        }
      }
    } catch (err) {
      logger.error('Evening summary job failed', { error: err.message });
    }
  }, { timezone: 'Asia/Kolkata' });

  logger.info('Evening summary job scheduled (7:00 PM IST daily)');
}

module.exports = { startEveningSummaryJob };
