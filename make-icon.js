const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#241a4d"/><stop offset="1" stop-color="#0c0a1a"/></linearGradient>
<linearGradient id="w" gradientUnits="userSpaceOnUse" x1="200" y1="200" x2="830" y2="830"><stop offset="0" stop-color="#8b5cf6"/><stop offset=".55" stop-color="#ec4899"/><stop offset="1" stop-color="#fb923c"/></linearGradient>
<linearGradient id="s" gradientUnits="userSpaceOnUse" x1="300" y1="300" x2="730" y2="730"><stop offset="0" stop-color="#22d3ee"/><stop offset=".5" stop-color="#6366f1"/><stop offset="1" stop-color="#c084fc"/></linearGradient>
<radialGradient id="g" cx=".3" cy=".2" r=".8"><stop offset="0" stop-color="#7c3aed" stop-opacity=".55"/><stop offset="1" stop-color="#7c3aed" stop-opacity="0"/></radialGradient>
</defs>
<rect x="64" y="64" width="896" height="896" rx="200" fill="url(#bg)"/>
<rect x="64" y="64" width="896" height="896" rx="200" fill="url(#g)"/>
<g fill="none" stroke-linecap="round" stroke-width="64" transform="rotate(-90 512 512)">
<circle cx="512" cy="512" r="300" stroke="rgba(255,255,255,.08)"/><circle cx="512" cy="512" r="190" stroke="rgba(255,255,255,.08)"/>
<circle cx="512" cy="512" r="300" pathLength="100" stroke="url(#w)" stroke-dasharray="72 100"/>
<circle cx="512" cy="512" r="190" pathLength="100" stroke="url(#s)" stroke-dasharray="58 100"/>
</g></svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:transparent">${svg}</body>`));
  await new Promise((r) => setTimeout(r, 600));
  const img = await w.webContents.capturePage();
  fs.writeFileSync('build/icon.png', img.toPNG());
  app.quit();
});
