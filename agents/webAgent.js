'use strict';

class WebAgent{

  constructor(core){
    this.search=core.getModule('search');
  }

  async searchWeb(query){

    if(!this.search)
      return 'Arama modülü bulunamadı.';

    return await this.search.search(query);

  }

}

module.exports=WebAgent;
