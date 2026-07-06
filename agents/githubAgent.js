'use strict';

const {exec}=require('child_process');

class GithubAgent{

  run(cmd){

    return new Promise(resolve=>{

      exec(cmd,{maxBuffer:1024*1024},(e,out,err)=>{

        if(e)
          return resolve(err||e.message);

        resolve(out);

      });

    });

  }

  async init(dir){

    return await this.run(`cd "${dir}" && git init`);

  }

  async status(dir){

    return await this.run(`cd "${dir}" && git status`);

  }

}

module.exports=GithubAgent;
