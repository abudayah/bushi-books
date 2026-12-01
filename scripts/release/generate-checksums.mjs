#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const INSTALLER_EXTENSIONS = ['.dmg', '.zip', '.exe', '.deb', '.appimage'];

export function findInstallers(directory) {
  return readdirSync(directory)
    .filter((name) => INSTALLER_EXTENSIONS.includes(path.extname(name).toLowerCase()))
    .sort();
}

export function assertRequiredAssetTypes(installers, requiredTypes) {
  const normalized = requiredTypes
    .map((type) => type.replace(/^\./, '').toLowerCase())
    .filter(Boolean);

  const missing = normalized.filter(
    (type) => !installers.some((name) => path.extname(name).toLowerCase() === `.${type}`),
  );

  if (missing.length > 0) {
    throw new Error(
      `Missing required installer type(s): ${missing.join(', ')}. Found: ${installers.join(', ') || '(none)'}.`,
    );
  }
}

export function buildChecksumLines(directory, installers) {
  return installers.map((name) => {
    const digest = createHash('sha256').update(readFileSync(path.join(directory, name))).digest('hex');
    return `${digest}  ${name}`;
  });
}

export function writeChecksumManifest({ directory, output, requiredTypes = [] }) {
  const installers = findInstallers(directory);
  if (installers.length === 0) {
    throw new Error(`No installers (${INSTALLER_EXTENSIONS.join(', ')}) found in ${directory}.`);
  }

  assertRequiredAssetTypes(installers, requiredTypes);

  const lines = buildChecksumLines(directory, installers);
  writeFileSync(output, `${lines.join('\n')}\n`);
  return { installers, lines };
}

function readArgument(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function main() {
  const directory = path.resolve(readArgument('--dir') ?? 'release');
  const output = readArgument('--output');
  const requiredTypes = (readArgument('--require') ?? '').split(/[\s,]+/).filter(Boolean);

  if (!output) {
    console.error('::error::Missing --output path.');
    process.exit(1);
  }

  try {
    const { installers } = writeChecksumManifest({ directory, output, requiredTypes });
    console.log(`Wrote ${output} for ${installers.length} installer(s): ${installers.join(', ')}`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
