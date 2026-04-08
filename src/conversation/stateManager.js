'use strict';

const db = require('../services/database');

const STATES = {
  IDLE: 'idle',
  CLARIFYING: 'clarifying',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  ONBOARDING: 'onboarding',
};

async function setState(userId, state, pendingAction = null, clarificationCount = null) {
  const fields = { conversation_state: state };
  if (pendingAction !== undefined) fields.pending_action = pendingAction;
  if (clarificationCount !== null) fields.clarification_count = clarificationCount;
  await db.updateUser(userId, fields);
}

async function resetToIdle(userId) {
  await db.updateUser(userId, {
    conversation_state: STATES.IDLE,
    pending_action: null,
    clarification_count: 0,
  });
}

async function incrementClarification(userId, currentCount) {
  await db.updateUser(userId, { clarification_count: currentCount + 1 });
  return currentCount + 1;
}

async function setClarifying(userId, pendingAction, currentCount) {
  const newCount = currentCount + 1;
  await db.updateUser(userId, {
    conversation_state: STATES.CLARIFYING,
    pending_action: pendingAction,
    clarification_count: newCount,
  });
  return newCount;
}

async function setAwaitingConfirmation(userId, pendingAction) {
  await db.updateUser(userId, {
    conversation_state: STATES.AWAITING_CONFIRMATION,
    pending_action: pendingAction,
  });
}

module.exports = { STATES, setState, resetToIdle, incrementClarification, setClarifying, setAwaitingConfirmation };
