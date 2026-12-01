#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function normalizeTag(tag) {
  return String(tag ?? '').trim().replace(/^v/, '');
}

export function verifyLockfileConsistency({ packageJson, packageLock }) {
  const version = packageJson?.version;
  const errors = [];

  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
    errors.push(`package.json version ${version ?? '(missing)'} is not MAJOR.MINOR.PATCH.`);
  }

  if (packageLock?.version !== version) {
    errors.push(`package-lock.json top-level version is ${packageLock?.version ?? '(missing)'} but package.json version is ${version ?? '(missing)'}.`);
  }

  const lockRootVersion = packageLock?.packages?.['']?.version;
  if (lockRootVersion !== version) {
    errors.push(`package-lock.json packages[""].version is ${lockRootVersion ?? '(missing)'} but package.json version is ${version ?? '(missing)'}.`);
  }

  return errors;
}

export function verifyVersionConsistency({ tag, packageJson, packageLock }) {
  const expected = normalizeTag(tag);

  if (!/^\d+\.\d+\.\d+$/.test(expected)) {
    return [`Tag "${tag}" is not a release tag of the form vMAJOR.MINOR.PATCH.`];
  }

  const errors = [];

  if (packageJson?.version !== expected) {
    errors.push(`package.json version is ${packageJson?.version ?? '(missing)'} but the tag is ${tag}.`);
  }

  if (packageLock?.version !== expected) {
    errors.push(`package-lock.json top-level version is ${packageLock?.version ?? '(missing)'} but the tag is ${tag}.`);
  }

  const lockRootVersion = packageLock?.packages?.['']?.version;
  if (lockRootVersion !== expected) {
    errors.push(`package-lock.json packages[""].version is ${lockRootVersion ?? '(missing)'} but the tag is ${tag}.`);
  }

  return errors;
}

function readProjectVersions(root) {
  return {
    packageJson: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')),
    packageLock: JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')),
  };
}

function readArgument(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function main() {
  const tag = readArgument('--tag') ?? process.env.RELEASE_TAG;
  const root = path.resolve(readArgument('--root') ?? process.cwd());
  const versions = readProjectVersions(root);

  if (!tag) {
    const errors = verifyLockfileConsistency(versions);
    if (errors.length > 0) {
      for (const error of errors) {
        console.error(`::error::${error}`);
      }
      console.error('Bump package.json and package-lock.json together before committing.');
      process.exit(1);
    }

    console.log(`package.json and package-lock.json agree on version ${versions.packageJson.version}.`);
    return;
  }

  const errors = verifyVersionConsistency({ tag, ...versions });
  if (errors.length > 0) {
    for (const error of errors) {
      console.error(`::error::${error}`);
    }
    console.error('The tag was not moved. Bump package.json and package-lock.json, commit on main, create a new tag, and push it.');
    process.exit(1);
  }

  console.log(`Release tag ${tag} matches package.json and package-lock.json (${normalizeTag(tag)}).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
