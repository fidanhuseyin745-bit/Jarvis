'use strict';

class AIParser {

  constructor(core){
    this.ai=core.getModule('ai');
  }

  async parse(task){

    const prompt=`
Sen Jarvis Tool Planner'sın.

Görevi aşağıdaki araçlara çevir.

Araçlar:

proje oluştur
klasör oluştur
çalıştır
oluştur

Sadece araç komutlarını yaz.

Görev:

${task}
`;

    const result=await this.ai.chat(
      'tool-parser',
      prompt
    );

    return result
      .split('\n')
      .map(x=>x.trim())
      .filter(Boolean);

  }

}

module.exports=AIParser;
