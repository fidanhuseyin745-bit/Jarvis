'use strict';

const Planner = require('./planner');
const Executor = require('./executor');

class Workflow {

  constructor(core) {

    this.core = core;

    this.planner = new Planner(core);
    this.executor = new Executor(core);

  }

  async start(task, assistant) {

    const plan = await this.planner.plan(task);

    console.log('\n===== PLAN =====');

    for (const step of plan) {
      console.log(step);
    }

    console.log('\n===== EXECUTION =====');

    return await this.executor.execute(
      plan,
      assistant
    );

  }

}

module.exports = Workflow;
