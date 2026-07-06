'use strict';

const readline = require('node:readline/promises');
const { stdin: input, stdout: output } = require('node:process');

const CommandManager = require('./commandManager');

class Assistant {

  constructor(core) {

    this.core = core;
    this.ai = core.getModule('ai');
    this.logger = core.getModule('logger');

    this.commandManager = new CommandManager();
    this.commandManager.load();

    this.rl = null;
    this.sessionId = 'terminal-session';

  }

  async start() {

    this.rl = readline.createInterface({
      input,
      output
    });

    console.log('\x1b[32mJarvis hazır.\x1b[0m\n');

    while (true) {

      const command = (await this.rl.question('\x1b[36mSen > \x1b[0m')).trim();

      if (!command) continue;

      if (
        command.toLowerCase() === 'exit' ||
        command.toLowerCase() === 'quit'
      ) {
        break;
      }

      try {

        const result = await this.commandManager.execute(command, this);

        if (result !== null) {
          console.log(`\x1b[32mJarvis > \x1b[0m${result}\n`);
          continue;
        }

        const answer = await this.ai.chat(
          this.sessionId,
          command
        );

        console.log(`\x1b[32mJarvis > \x1b[0m${answer}\n`);

      } catch (err) {

        console.log(`\x1b[31mJarvis (Hata) > ${err.message}\x1b[0m\n`);

      }

    }

    this.rl.close();

  }

}

module.exports = Assistant;
