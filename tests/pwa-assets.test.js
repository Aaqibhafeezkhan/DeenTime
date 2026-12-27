const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const root=path.join(__dirname,'..');const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const manifest=JSON.parse(read('manifest.json'));const index=read('index.html');const worker=read('service-worker.js');const browser=read('browserconfig.xml');
for(const name of ['index.html','privacy.html','style.css','offline-fallback.css','praytimes.js','names-of-allah.js','script-core.js','phase4.js','phase5.js','phase6.js','phase7.js','phase8-features.js','manifest.json']){assert.ok(fs.existsSync(path.join(root,name)),`Missing local shell asset: ${name}`);assert.ok(worker.includes(`'${name}'`),`Not precached: ${name}`);}
for(const icon of manifest.icons){assert.ok(!/^https?:\/\//.test(icon.src),`Expected local manifest icon: ${icon.src}`);assert.ok(fs.existsSync(path.join(root,icon.src)),`Missing icon: ${icon.src}`);}
assert.match(index,/apple-touch-icon/);assert.ok(fs.existsSync(path.join(root,'icons/icon-192x192.png')));assert.ok(fs.existsSync(path.join(root,'icons/icon-152x152.png')));assert.match(browser,/icon-152x152\.png/);
console.log('PWA manifest and offline asset checks passed');

// Runs the real service-worker.js install handler against a mock cache. The mock follows Cache.add/addAll:
// a URL that cannot be fetched rejects its own call, and addAll rejects as a whole.
const vm=require('node:vm');
const scope='https://example.test/app/';
function runInstall(unavailable){
    const listeners={};const stored=new Set();const warnings=[];const errors=[];let skipped=false;
    const cache={
        add: async url=>{if(unavailable.has(url))throw new TypeError('Request failed: '+url);stored.add(url);},
        addAll: async urls=>{await Promise.all(urls.map(url=>cache.add(url)));},
        match: async url=>stored.has(url)?{}:undefined
    };
    const sandbox={
        URL,console:{warn:(...args)=>warnings.push(args),error:(...args)=>errors.push(args)},
        caches:{open:async()=>cache,keys:async()=>[],delete:async()=>true},
        clients:{claim:async()=>{},matchAll:async()=>[]},
        fetch:async()=>({ok:true})
    };
    sandbox.self={
        registration:{scope},location:new URL(scope),
        addEventListener:(type,fn)=>{listeners[type]=fn;},
        skipWaiting:async()=>{skipped=true;},
        clients:sandbox.clients
    };
    vm.createContext(sandbox);
    vm.runInContext(worker,sandbox,{filename:'service-worker.js'});
    let pending;
    listeners.install({waitUntil:promise=>{pending=promise;}});
    return pending.then(
        ()=>({failed:null,stored,warnings,errors,skipped,message:listeners.message}),
        error=>({failed:error,stored,warnings,errors,skipped,message:listeners.message})
    );
}
(async()=>{
    const icon='https://example.test/app/icons/icon-72x72.png';
    const optional=await runInstall(new Set([icon]));
    assert.equal(optional.failed,null,'Service worker install aborted because an optional icon was unavailable');
    assert.equal(optional.skipped,true,'Service worker did not finish installing after an optional asset failed');
    assert.ok(optional.stored.has('https://example.test/app/index.html'),'Required shell asset was not cached');
    assert.ok(optional.stored.has('https://example.test/app/icons/icon-512x512.png'),'Other optional assets were not cached');
    assert.ok(optional.warnings.some(args=>args.includes(icon)),'Missing diagnostic for the optional asset that failed');
    const reported=await new Promise(resolve=>{optional.message({data:{type:'DEENTIME_GET_VERSION'},source:{postMessage:resolve},waitUntil:()=>{}});});
    assert.equal(reported.saved,true,'App reported as unsaved although only an optional icon is missing');

    const required='https://example.test/app/style.css';
    const shell=await runInstall(new Set([required]));
    assert.ok(shell.failed,'Service worker install should fail when a required shell asset is unavailable');
    assert.equal(shell.skipped,false,'Service worker should not activate when a required shell asset is missing');
    assert.ok(shell.errors.some(args=>args.includes(required) || String(args[1]&&args[1].message).includes(required)),'Missing diagnostic for the required asset that failed');
    console.log('Service worker install resilience checks passed');
})();
