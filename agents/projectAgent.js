'use strict';

const fs=require('fs');
const path=require('path');
const os=require('os');

class ProjectAgent{

  create(name){

    const dir=path.join(os.homedir(),name);

    fs.mkdirSync(dir,{recursive:true});

    return dir;

  }

}

module.exports=ProjectAgent;
