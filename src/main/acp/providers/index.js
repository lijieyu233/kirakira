'use strict';

const traeCli = require('./trae-cli');
const workbuddyCli = require('./workbuddy-cli');

const PROVIDERS = Object.freeze({
  'trae-cli': traeCli,
  'workbuddy-cli': workbuddyCli,
});

const ACP_CLI_ENGINES = Object.freeze(Object.keys(PROVIDERS));

function isAcpCliEngine(engineId) {
  return typeof engineId === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, engineId);
}

function getProvider(engineId) {
  if (!isAcpCliEngine(engineId)) {
    throw Object.assign(new Error('未知的 ACP CLI 引擎'), { code: 'INVALID_ACP_ENGINE' });
  }
  return PROVIDERS[engineId];
}

module.exports = {
  PROVIDERS,
  ACP_CLI_ENGINES,
  isAcpCliEngine,
  getProvider,
};
