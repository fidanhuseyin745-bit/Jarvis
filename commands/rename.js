'use strict';

const fs=require('fs');
const path=require('path');
const os=require('os');

module.exports={
  name:'yeniden adlandır',

  async execute(input){

    const args=input.replace(/^yeniden adlandır/i,'').trim().split(' ');

    if(args.length<2) return 'Kullanım: yeniden adlandır eski yeni';

    const oldPath=path.join(os.homedir(),args[0]);
    const newPath=path.join(os.homedir(),args[1]);

    if(!fs.existsSync(oldPath))
      return 'Dosya bulunamadı.';

    fs.renameSync(oldPath,newPath);

    return 'Dosya yeniden adlandırıldı.';
  }
};
