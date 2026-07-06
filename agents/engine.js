'use strict';

const Planner = require('./planner');
const Executor = require('./executor');

class Engine {

  constructor(core) {

    this.core = core;

    this.planner = new Planner(core);
    this.executor = new Executor(core);

  }

  setCommandManager(manager) {
    this.executor.setCommandManager(manager);
  }

  async run(task, assistant) {

    const plan = await this.planner.plan(task);

    console.log('\n===== PLAN =====');

    for (const step of plan) {
      console.log(step);
    }

    console.log('\n===== EXECUTION =====');

    const results = await this.executor.execute(
      plan,
      assistant
    );

    console.log('\n===== END =====');

    return results;

  }

}

module.exports = Engine;
