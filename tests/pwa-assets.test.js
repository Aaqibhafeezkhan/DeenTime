const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const root=path.join(__dirname,'..');const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const manifest=JSON.parse(read('manifest.json'));const index=read('index.html');const worker=read('service-worker.js');const browser=read('browserconfig.xml');
for(const name of ['index.html','privacy.html','style.css','offline-fallback.css','praytimes.js','names-of-allah.js','script-core.js','phase4.js','phase5.js','phase6.js','phase7.js','manifest.json']){assert.ok(fs.existsSync(path.join(root,name)),`Missing local shell asset: ${name}`);assert.ok(worker.includes(`'${name}'`),`Not precached: ${name}`);}
for(const icon of manifest.icons){assert.ok(!/^https?:\/\//.test(icon.src),`Expected local manifest icon: ${icon.src}`);assert.ok(fs.existsSync(path.join(root,icon.src)),`Missing icon: ${icon.src}`);}
assert.match(index,/apple-touch-icon/);assert.ok(fs.existsSync(path.join(root,'icons/icon-192x192.png')));assert.ok(fs.existsSync(path.join(root,'icons/icon-152x152.png')));assert.match(browser,/icon-152x152\.png/);
console.log('PWA manifest and offline asset checks passed');
