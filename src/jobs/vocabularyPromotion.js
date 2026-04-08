'use strict';

const cron = require('node-cron');
const { promoteToGlobal } = require('../memory/globalVocabulary');
const logger = require('../utils/logger');

/**
 * Promote high-confidence store vocabulary to global_vocabulary weekly.
 * Runs every Monday at 2:00 AM IST.
 */
function startVocabularyPromotionJob() {
  cron.schedule('0 2 * * 1', async () => {
    logger.info('Vocabulary promotion job started');
    try {
      const promoted = await promoteToGlobal();
      logger.info('Vocabulary promotion job complete', { promoted });
    } catch (err) {
      logger.error('Vocabulary promotion job failed', { error: err.message });
    }
  }, { timezone: 'Asia/Kolkata' });

  logger.info('Vocabulary promotion job scheduled (Monday 2:00 AM IST)');
}

module.exports = { startVocabularyPromotionJob };
