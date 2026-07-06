'use strict';

const Planner = require('./planner');
const Executor = require('./executor');

class AgentManager {

  constructor(core) {

    this.core = core;

    this.planner = new Planner(core);
    this.executor = new Executor(core);

  }

  setCommandManager(manager) {
    this.executor.setCommandManager(manager);
  }

  async run(task, assistant) {

    const tasks = await this.planner.plan(task);

    const results = await this.executor.execute(
      tasks,
      assistant
    );

    return results;

  }

}

module.exports = AgentManager;
