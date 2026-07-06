'use strict';

const fs=require('fs');
const path=require('path');
const os=require('os');

module.exports={
  name:'ara',

  async execute(input){

    const file=input.replace(/^ara/i,'').trim();

    function search(dir){
      const list=fs.readdirSync(dir);

      for(const item of list){
        const full=path.join(dir,item);

        if(item===file) return full;

        if(fs.statSync(full).isDirectory()){
          try{
            const result=search(full);
            if(result) return result;
          }catch{}
        }
      }

      return null;
    }

    const result=search(os.homedir());

    return result||'Bulunamadı.';
  }
};
