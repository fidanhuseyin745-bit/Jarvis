'use strict';

const Engine = require('../agents/engine');

module.exports = {
  name: 'görevi yap',

  async execute(input, assistant) {

    const task = input
      .replace(/^görevi yap/i, '')
      .trim();

    if (!task)
      return 'Görev belirt.';

    const engine = new Engine(assistant.core);

    engine.executor.setCommandManager(
      assistant.commandManager
    );

    const results = await engine.run(
      task,
      assistant
    );

    let output = '\n===== SONUÇ =====\n\n';

    for (const item of results) {

      output += `${item.task}\n`;

      output += `=> ${item.result}\n\n`;

    }

    return output;

  }

};
