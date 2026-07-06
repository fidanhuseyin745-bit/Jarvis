'use strict';

class Executor {

  constructor(core) {

    this.core = core;
    this.logger = core.getModule('logger');
    this.commandManager = null;

  }

  setCommandManager(manager) {
    this.commandManager = manager;
  }

  normalize(task) {

    const text = task.trim();

    if (/^proje oluştur/i.test(text))
      return text.toLowerCase();

    if (/^çalıştır/i.test(text))
      return text.toLowerCase();

    if (/^oluştur/i.test(text))
      return text.toLowerCase();

    if (/^klasör oluştur/i.test(text))
      return text.toLowerCase();

    return null;

  }

  async execute(tasks, assistant) {

    const results = [];

    for (const task of tasks) {

      this.logger?.info?.(`[Executor] ${task}`);

      try {

        if (!this.commandManager) {

          results.push({
            task,
            result: 'CommandManager bulunamadı.'
          });

          continue;

        }

        const command = this.normalize(task);

        if (!command) {

          results.push({
            task,
            result: 'Bu görev çalıştırılamıyor.'
          });

          continue;

        }

        const result = await this.commandManager.execute(
          command,
          assistant
        );

        results.push({
          task,
          result
        });

      } catch (err) {

        results.push({
          task,
          result: err.message
        });

      }

    }

    return results;

  }

}

module.exports = Executor;
