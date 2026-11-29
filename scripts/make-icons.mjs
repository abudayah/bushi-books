import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const buildDir = 'build';
const publicDir = 'public';
const source = join(buildDir, 'icon.png');

if (!existsSync(source)) {
  console.error('build/icon.png is missing — add the 1024x1024 Bushi icon first.');
  process.exit(1);
}

mkdirSync(buildDir, { recursive: true });
mkdirSync(publicDir, { recursive: true });

if (process.platform !== 'darwin') {
  console.log('Icon conversion needs macOS (sips + iconutil). build/icon.png is used directly elsewhere.');
  process.exit(0);
}

// Apply macOS rounded-squircle mask + transparent padding so the Dock icon never looks like a sharp square.
const masked = join(buildDir, '.icon-masked.png');
const swiftScript = `
import AppKit
let args = CommandLine.arguments
let srcPath = args[1]
let dstPath = args[2]
guard let src = NSImage(contentsOfFile: srcPath) else { exit(1) }
let size = 1024
let pad: CGFloat = 88
let box = NSRect(x: pad, y: pad, width: CGFloat(size) - pad * 2, height: CGFloat(size) - pad * 2)
let radius: CGFloat = 190
let rep = NSBitmapImageRep(
  bitmapDataPlanes: nil,
  pixelsWide: size,
  pixelsHigh: size,
  bitsPerSample: 8,
  samplesPerPixel: 4,
  hasAlpha: true,
  isPlanar: false,
  colorSpaceName: .deviceRGB,
  bytesPerRow: 0,
  bitsPerPixel: 0
)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.clear.setFill()
NSRect(x: 0, y: 0, width: size, height: size).fill()
let path = NSBezierPath(roundedRect: box, xRadius: radius, yRadius: radius)
path.addClip()
src.draw(in: box, from: .zero, operation: .sourceOver, fraction: 1.0)
NSGraphicsContext.restoreGraphicsState()
guard let data = rep.representation(using: .png, properties: [:]) else { exit(1) }
try data.write(to: URL(fileURLWithPath: dstPath))
`;
const swiftFile = join(buildDir, '.mask.swift');
writeFileSync(swiftFile, swiftScript);
execFileSync('swift', [swiftFile, source, masked], { stdio: 'inherit' });
rmSync(swiftFile, { force: true });

function resize(size, out) {
  execFileSync('sips', ['-z', String(size), String(size), masked, '--out', out], { stdio: 'ignore' });
}

resize(512, join(publicDir, 'icon.png'));

const iconset = join(buildDir, 'icon.iconset');
rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  resize(size, join(iconset, `icon_${size}x${size}.png`));
  resize(size * 2, join(iconset, `icon_${size}x${size}@2x.png`));
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(buildDir, 'icon.icns')]);
rmSync(iconset, { recursive: true, force: true });

// ICO container holding PNG payloads (supported by Windows Vista+ and electron-builder).
const icoSizes = [16, 32, 48, 64, 128, 256];
const tmp = join(buildDir, '.ico-tmp');
mkdirSync(tmp, { recursive: true });
const entries = icoSizes.map((size) => {
  const file = join(tmp, `${size}.png`);
  resize(size, file);
  return { size, data: readFileSync(file) };
});
rmSync(tmp, { recursive: true, force: true });
rmSync(masked, { force: true });

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(entries.length, 4);
const directory = Buffer.alloc(16 * entries.length);
let offset = header.length + directory.length;
entries.forEach((entry, i) => {
  const base = i * 16;
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base);
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1);
  directory.writeUInt8(0, base + 2);
  directory.writeUInt8(0, base + 3);
  directory.writeUInt16LE(1, base + 4);
  directory.writeUInt16LE(32, base + 6);
  directory.writeUInt32LE(entry.data.length, base + 8);
  directory.writeUInt32LE(offset, base + 12);
  offset += entry.data.length;
});
writeFileSync(join(buildDir, 'icon.ico'), Buffer.concat([header, directory, ...entries.map((e) => e.data)]));

console.log('Wrote build/icon.icns, build/icon.ico, public/icon.png');