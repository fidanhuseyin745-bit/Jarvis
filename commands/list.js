'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'listele',
  aliases: ['ls'],

  async execute(input) {

    const folder = input
      .replace(/^listele/i, '')
      .replace(/^ls/i, '')
      .trim();

    const target = folder
      ? path.join(os.homedir(), folder)
      : os.homedir();

    if (!fs.existsSync(target)) {
      return 'Klasör bulunamadı.';
    }

    const files = fs.readdirSync(target);

    if (files.length === 0) {
      return 'Klasör boş.';
    }

    return files.join('\n');
  }
};
