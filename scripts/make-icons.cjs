/**
 * Draws the Chating logo and writes every icon file the app serves:
 *   app/icon.svg              browser tab icon (vector, used by modern browsers)
 *   app/favicon.ico           16/32/48 px fallback for older browsers
 *   app/apple-icon.png        180 px, full-bleed (iOS rounds the corners itself)
 *   public/icons/icon-192.png, icon-512.png                  manifest "any" icons (rounded square)
 *   public/icons/maskable-192.png, maskable-512.png          manifest "maskable" icons (logo inside the safe zone)
 *
 * The mark: two overlapping chat bubbles on the ink square. The blue one behind runs from Telegram's
 * blue to Messenger's blue; the white one in front is the single inbox both feed into.
 * components/Logo.tsx draws the same shapes in the app; keep the two in step.
 *
 * sharp is not a dependency of the app. To run this once:
 *   npm i --prefix <some temp folder> sharp
 *   NODE_PATH=<some temp folder>/node_modules node scripts/make-icons.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const INK = "#0f1419";
const TELEGRAM = "#229ed9";
const MESSENGER = "#0866ff";

/** The bubbles on a 64-unit grid, without the background. */
function glyph() {
  return `
  <defs>
    <linearGradient id="g" x1="52" y1="11" x2="26" y2="35" gradientUnits="userSpaceOnUse">
      <stop stop-color="${TELEGRAM}"/>
      <stop offset="1" stop-color="${MESSENGER}"/>
    </linearGradient>
  </defs>
  <rect x="23" y="11" width="30" height="23" rx="9" fill="url(#g)"/>
  <g fill="${INK}" stroke="${INK}" stroke-width="5" stroke-linejoin="round">
    <rect x="11" y="23" width="33" height="24" rx="9"/>
    <path d="M15.5 42 13 53.5 25.5 45z"/>
  </g>
  <g fill="#fff">
    <rect x="11" y="23" width="33" height="24" rx="9"/>
    <path d="M15.5 42 13 53.5 25.5 45z" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>
  </g>
  <g fill="${INK}">
    <circle cx="20" cy="35" r="2.6"/>
    <circle cx="27.5" cy="35" r="2.6"/>
    <circle cx="35" cy="35" r="2.6"/>
  </g>`;
}

/** Rounded ink square with the bubbles: the everyday icon. */
const rounded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="${INK}"/>${glyph()}
</svg>
`;

/** Full-bleed ink square, bubbles scaled about the centre (for maskable and Apple icons). */
function fullBleed(scale) {
  const c = 32.5; // centre of the bubbles
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="${INK}"/>
  <g transform="translate(${c} ${c}) scale(${scale}) translate(${-c} ${-c})">${glyph()}</g>
</svg>
`;
}

const root = path.resolve(__dirname, "..");
const out = (p) => path.join(root, p);

async function png(svg, size) {
  return sharp(Buffer.from(svg), { density: 72 * (size / 64) * 4 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico that holds PNG images (supported by every browser that still asks for favicon.ico). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

(async () => {
  fs.mkdirSync(out("public/icons"), { recursive: true });
  fs.writeFileSync(out("app/icon.svg"), rounded);

  const favicon = [];
  for (const size of [16, 32, 48]) favicon.push({ size, data: await png(rounded, size) });
  fs.writeFileSync(out("app/favicon.ico"), ico(favicon));

  // iOS masks the corners itself and shows transparency as black, so this one is full-bleed.
  fs.writeFileSync(out("app/apple-icon.png"), await png(fullBleed(0.86), 180));

  for (const size of [192, 512]) {
    fs.writeFileSync(out(`public/icons/icon-${size}.png`), await png(rounded, size));
    // Maskable: launchers may crop to a circle of 80% of the width, so the bubbles stay inside it.
    fs.writeFileSync(out(`public/icons/maskable-${size}.png`), await png(fullBleed(0.72), size));
  }
  console.log("icons written");
})();
