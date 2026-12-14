#!/usr/bin/env node
/**
 * tools/build.js — сборка одностраничной игры: склеивает js/*.js в единый index.html.
 * Запуск:  node tools/build.js
 * (В браузере build.js НЕ нужен — index.html самодостаточен.)
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const parts = fs.readdirSync(path.join(root, 'js')).filter(f => /^\d+_.*\.js$/.test(f)).sort();
if (!parts.length) { console.error('Нет файлов в js/'); process.exit(1); }

const js = parts.map(f => {
  const code = fs.readFileSync(path.join(root, 'js', f), 'utf8');
  return '/* ===== ' + f + ' ===== */\n' + code;
}).join('\n');

const css = fs.readFileSync(path.join(root, 'css', 'style.css'), 'utf8');
const tpl = fs.readFileSync(path.join(root, 'src', 'index.template.html'), 'utf8');

const out = tpl
  .replace('/*__CSS__*/', () => css)
  .replace('/*__JS__*/', () => js);

// Защита: внутри склеенного скрипта не должно остаться «</script>», ломающего разметку.
if (/<\/script>/i.test(js)) {
  console.error('В JS найден </script> — замените на "<\\/script>"');
  process.exit(1);
}

fs.writeFileSync(path.join(root, 'index.html'), out);
console.log('index.html собран: ' + parts.length + ' модулей, ' + (out.length / 1024).toFixed(1) + ' КБ');
