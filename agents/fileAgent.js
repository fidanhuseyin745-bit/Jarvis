'use strict';

const fs=require('fs');
const path=require('path');

class FileAgent{

  write(file,content){

    fs.mkdirSync(path.dirname(file),{
      recursive:true
    });

    fs.writeFileSync(file,content);

    return true;

  }

  read(file){

    return fs.readFileSync(file,'utf8');

  }

  exists(file){

    return fs.existsSync(file);

  }

}

module.exports=FileAgent;
