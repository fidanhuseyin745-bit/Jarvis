'use strict';

const { execSync } = require('child_process');
const os = require('os');

const projectContext = require('../agents/projectContext');

module.exports = {

  name: 'çalıştır',

  async execute(input) {

    const command = input
      .replace(/^çalıştır/i, '')
      .trim();

    if (!command)
      return 'Komut belirt.';

    const cwd =
      projectContext.get() || os.homedir();

    try {

      const result = execSync(command, {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe'
      });

      return result || 'Komut tamamlandı.';

    } catch (err) {

      return err.stdout || err.stderr || err.message;

    }

  }

};
