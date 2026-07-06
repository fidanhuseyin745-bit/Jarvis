'use strict';

class MemoryAgent {

  constructor(core){
    this.memory = core.getModule('memory');
  }

  async save(key,value){
    return await this.memory.save(key,{value});
  }

  async load(key){
    return await this.memory.load(key);
  }

}

module.exports = MemoryAgent;
