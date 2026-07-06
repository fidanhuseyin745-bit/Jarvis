'use strict';

const config = require('./config');

module.exports = {
  name: 'config',
  priority: 10,

  async initialize() {},
  async shutdown() {},

  ...config
};

