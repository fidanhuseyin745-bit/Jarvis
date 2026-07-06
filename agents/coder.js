'use strict';

class Coder {

  constructor(core) {
    this.core = core;
    this.ai = core.getModule('ai');
  }

  async generate(fileName, description) {

    const prompt = `
Sen kıdemli bir Node.js yazılım geliştiricisisin.

Kurallar:

- SADECE dosya içeriğini üret.
- Markdown kullanma.
- \`\`\` kullanma.
- Açıklama yazma.
- Tam çalışan kod üret.
- Kod yarım kalmayacak.
- import/require eksik olmayacak.
- Syntax hatası olmayacak.
- Dosya doğrudan çalıştırılabilir olacak.

Dosya:

${fileName}

Açıklama:

${description}
`;

    let result = await this.ai.chat(
      'coder-agent',
      prompt
    );

    result = result
      .replace(/```[a-z]*/gi, '')
      .replace(/```/g, '')
      .trim();

    return result;

  }

}

module.exports = Coder;
