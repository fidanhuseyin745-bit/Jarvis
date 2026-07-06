'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const Coder = require('../agents/coder');
const projectContext = require('../agents/projectContext');

module.exports = {

  name: 'oluştur',

  async execute(input, assistant) {

    const text = input.replace(/^oluştur/i, '').trim();

    const firstSpace = text.indexOf(' ');

    if (firstSpace === -1) {
      return 'Kullanım: oluştur dosya açıklama';
    }

    const fileName = text.substring(0, firstSpace);
    const description = text.substring(firstSpace + 1);

    const coder = new Coder(assistant.core);

    const code = await coder.generate(
      fileName,
      description
    );

    const project =
      projectContext.get() || os.homedir();

    const target = path.join(project, fileName);

    fs.mkdirSync(path.dirname(target), {
      recursive: true
    });

    fs.writeFileSync(target, code);

    return `Kod oluşturuldu:\n${target}`;

  }

};
