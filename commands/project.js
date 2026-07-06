'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const projectContext = require('../agents/projectContext');

module.exports = {

  name: 'proje oluştur',

  async execute(input) {

    const name = input
      .replace(/^proje oluştur/i, '')
      .trim();

    if (!name)
      return 'Proje adı belirt.';

    const dir = path.join(os.homedir(), name);

    fs.mkdirSync(dir, {
      recursive: true
    });

    projectContext.set(dir);

    return `Proje oluşturuldu:\n${dir}`;

  }

};
