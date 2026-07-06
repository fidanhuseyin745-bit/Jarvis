'use strict';

const { exec } = require('child_process');

class Terminal {

  async run(command) {

    return await new Promise(resolve => {

      exec(command,{maxBuffer:1024*1024},(err,stdout,stderr)=>{

        if(err)
          return resolve(stderr||err.message);

        resolve(stdout);

      });

    });

  }

}

module.exports = Terminal;
