// Startup file for cPanel hosting with Passenger (scripts/deploy-cpanel.sh copies it into the app as start.js).
// It loads the settings in .env (kept next to it, outside the public folder) and then runs Next.js's
// standalone server. Passenger decides the port itself (it takes over listen()).
const fs = require("node:fs");
const path = require("node:path");

try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
} catch (e) {
  console.error("[start] couldn't read .env:", e.message);
}
require("./server.js");
