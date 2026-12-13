'use strict';

// Starts IIS Express (serves public/ with choir-api.ashx, races-api.ashx and auth-api.ashx on port 8092)
// and then the webpack dev server.
// IIS Express is stopped together with the dev server.
// Override the IIS Express location with the IISEXPRESS_PATH environment variable.

const spawn = require('child_process').spawn;
const fs = require('fs');
const path = require('path');

const iisPort = 8092;
const repoRoot = path.resolve(__dirname, '..');
const publicDir = path.join(repoRoot, 'public');
const iisExpressPath =
    process.env.IISEXPRESS_PATH ||
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'IIS Express', 'iisexpress.exe');

if (!fs.existsSync(iisExpressPath)) {
    console.error(`IIS Express not found at ${iisExpressPath}. Set IISEXPRESS_PATH or run "npm start" instead.`);
    process.exit(1);
}

const iis = spawn(iisExpressPath, [`/path:${publicDir}`, `/port:${iisPort}`], {stdio: 'ignore'});
let shuttingDown = false;

iis.on('error', (err) => {
    console.error(`Failed to start IIS Express: ${err.message}`);
    process.exit(1);
});
iis.on('exit', (code) => {
    if (!shuttingDown) {
        // most likely the port is already taken by another IIS Express instance
        console.warn(`IIS Express exited (code ${code}). The APIs on port ${iisPort} may be unavailable.`);
    }
});

const dev = spawn('npm start', {cwd: repoRoot, stdio: 'inherit', shell: true});

function shutdown(code) {
    shuttingDown = true;
    iis.kill();
    process.exit(code);
}

dev.on('exit', (code) => shutdown(code || 0));
process.on('SIGINT', () => dev.kill());
process.on('SIGTERM', () => dev.kill());
