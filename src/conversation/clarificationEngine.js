'use strict';

const MAX_CLARIFICATIONS = 3;

const FAILED_MESSAGE = 'Maafi chahta hoon, samajh nahi aaya theek se. Ek baar clearly bolein ya text mein likhein?';

/**
 * Determine if clarification limit has been exceeded.
 */
function isLimitExceeded(clarificationCount) {
  return clarificationCount >= MAX_CLARIFICATIONS;
}

/**
 * Build a WhatsApp list message payload for disambiguation when
 * NLU has 2–4 discrete options.
 */
function buildListMessage(bodyText, options) {
  return {
    type: 'list',
    headerText: 'Ek cheez choose karein',
    bodyText,
    buttonLabel: 'Select karein',
    sections: [
      {
        rows: options.map((opt, i) => ({
          id: `opt_${i}`,
          title: opt.title,
          description: opt.description || undefined,
        })),
      },
    ],
  };
}

/**
 * Build a WhatsApp button message for yes/no confirmation.
 */
function buildConfirmationMessage(bodyText) {
  return {
    type: 'button',
    bodyText,
    buttons: [
      { id: 'confirm_yes', title: '✅ Haan, sahi' },
      { id: 'confirm_no', title: '❌ Nahi, galat' },
    ],
  };
}

module.exports = { MAX_CLARIFICATIONS, FAILED_MESSAGE, isLimitExceeded, buildListMessage, buildConfirmationMessage };
