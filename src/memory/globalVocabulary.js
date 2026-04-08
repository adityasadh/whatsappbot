'use strict';

const db = require('../services/database');
const logger = require('../utils/logger');

/**
 * Promote high-confidence store vocabulary to global_vocabulary
 * when it has been confirmed across >= 10 distinct stores.
 * Called by the weekly vocabulary promotion job.
 */
async function promoteToGlobal() {
  try {
    const candidates = await db.getStoreMemoryEligibleForPromotion();
    let promoted = 0;

    for (const candidate of candidates) {
      await db.upsertGlobalVocabulary(
        candidate.key_phrase,
        candidate.resolved_value,
        candidate.store_count,
        candidate.avg_confidence
      );
      promoted++;
    }

    logger.info('Global vocabulary promotion complete', { promoted });
    return promoted;
  } catch (err) {
    logger.error('Global vocabulary promotion failed', { error: err.message });
    return 0;
  }
}

module.exports = { promoteToGlobal };
