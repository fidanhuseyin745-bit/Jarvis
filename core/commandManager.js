'use strict';

const fs = require('fs');
const path = require('path');

class CommandManager {

  constructor() {
    this.commands = [];
  }

  load() {

    const dir = path.join(__dirname, '..', 'commands');

    if (!fs.existsSync(dir)) {
      return;
    }

    const files = fs.readdirSync(dir);

    for (const file of files) {

      if (!file.endsWith('.js')) continue;

      const command = require(path.join(dir, file));

      this.commands.push(command);
    }

  }

  async execute(input, assistant) {

    const text = input.toLowerCase();

    for (const command of this.commands) {

      if (text.startsWith(command.name.toLowerCase())) {
        return await command.execute(input, assistant);
      }

      if (command.aliases) {

        for (const alias of command.aliases) {

          if (text.startsWith(alias.toLowerCase())) {
            return await command.execute(input, assistant);
          }

        }

      }

    }

    return null;
  }

}

module.exports = CommandManager;
