'use strict';

const Planner=require('./planner');
const Executor=require('./executor');
const Coder=require('./coder');
const Reviewer=require('./reviewer');
const Debugger=require('./debugger');

class Orchestrator{

  constructor(core){

    this.planner=new Planner(core);
    this.executor=new Executor(core);
    this.coder=new Coder(core);
    this.reviewer=new Reviewer(core);
    this.debugger=new Debugger(core);

  }

}

module.exports=Orchestrator;
