const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads the shipped script-core.js with stubs for the globals it touches at load time.
const context = {
    PrayTimes: class { setMethod() {} adjust() {} getTimes() { return {}; } },
    document: { addEventListener() {}, getElementById() { return null; } },
    window: {},
    console
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'script-core.js'), 'utf8'), context, { filename: 'script-core.js' });

module.exports = context;
