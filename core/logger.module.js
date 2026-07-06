'use strict';

const logger = require('./logger');

module.exports = {
  name: 'logger',
  priority: 20,

  async initialize() {},
  async shutdown() {},

  ...logger
};
