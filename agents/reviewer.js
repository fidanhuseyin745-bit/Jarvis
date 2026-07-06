'use strict';

class Reviewer {

  constructor(core){
    this.core=core;
    this.ai=core.getModule('ai');
  }

  async review(code){

    return await this.ai.chat(
      'reviewer-agent',
`Bu kodu incele.

Hataları söyle.

Daha iyi hale getir.

${code}`
    );

  }

}

module.exports=Reviewer;
