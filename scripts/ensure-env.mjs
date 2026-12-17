// Prepara o .env antes do arranque: cria-o a partir do .env.example, acrescenta as
// variáveis novas que ainda não tenha (sem alterar as existentes) e troca cada
// segredo ainda com o valor "trocar" por um valor aleatório.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const path = new URL('../.env', import.meta.url);
const exampleText = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const keyOf = (line) => /^([A-Z_][A-Z0-9_]*)=/.exec(line)?.[1];

let before = existsSync(path) ? readFileSync(path, 'utf8') : exampleText;
const present = new Set(before.split(/\r?\n/).map(keyOf).filter(Boolean));
const missing = exampleText.split(/\r?\n/).filter((line) => keyOf(line) && !present.has(keyOf(line)));
let text = before;
if (missing.length) {
  text = `${text.replace(/\s*$/, '\n')}\n# Acrescentado a partir do .env.example\n${missing.join('\n')}\n`;
  console.log(`.env: acrescentadas ${missing.map(keyOf).join(', ')}`);
}

text = text.replace(/^([A-Z_]+)=trocar[ \t]*$/gm, (_, key) => {
  console.log(`.env: gerado valor aleatório para ${key}`);
  // Palavras-passe legíveis (sem caracteres que o shell interprete); segredos em hexadecimal.
  return `${key}=${key.endsWith('PASSWORD') ? randomBytes(15).toString('base64url') : randomBytes(32).toString('hex')}`;
});

if (text !== before || !existsSync(path)) writeFileSync(path, text);
