'use strict';

const memory = require('./memory');

module.exports = {
  name: 'memory',
  priority: 30,

  async initialize() {},
  async shutdown() {},

  ...memory
};
