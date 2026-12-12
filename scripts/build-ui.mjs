import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const read = (file) => readFileSync(new URL('../frontend/' + file, import.meta.url), 'utf8');
mkdirSync(new URL('../ui/', import.meta.url), { recursive: true });
const html = read('index.html')
  .replace('/* CSS */', () => read('style.css'))
  .replace('/* JS */', () => read('app.js').replace('/* CONNECTION-FLOW */', () => read('connection.js')));
writeFileSync(new URL('../ui/index.html', import.meta.url), html);
