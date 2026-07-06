'use strict';

const moduleManager = require('./moduleManager');

module.exports = {
  name: 'moduleManager',
  priority: 40,

  async initialize() {},
  async shutdown() {},

  ...moduleManager
};
