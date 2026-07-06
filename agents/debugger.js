'use strict';

class DebuggerAgent {

  constructor(core){
    this.core=core;
    this.ai=core.getModule('ai');
  }

  async fix(error){

    return await this.ai.chat(
      'debugger-agent',
`Bu hatayı düzelt.

${error}`
    );

  }

}

module.exports=DebuggerAgent;
