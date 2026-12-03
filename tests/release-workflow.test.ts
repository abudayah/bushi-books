import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const verifyScript = path.join(repoRoot, 'scripts', 'release', 'verify-version.mjs');
const checksumScript = path.join(repoRoot, 'scripts', 'release', 'generate-checksums.mjs');

const tempDirs: string[] = [];

function makeTempDir() {
  const directory = mkdtempSync(path.join(tmpdir(), 'bushi-release-'));
  tempDirs.push(directory);
  return directory;
}

function writeProject(root: string, versions: { package: string; lock?: string; lockRoot?: string }) {
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bushi-books', version: versions.package }));
  writeFileSync(
    path.join(root, 'package-lock.json'),
    JSON.stringify({
      name: 'bushi-books',
      version: versions.lock ?? versions.package,
      lockfileVersion: 3,
      packages: { '': { name: 'bushi-books', version: versions.lockRoot ?? versions.package } },
    }),
  );
}

function runScript(script: string, args: string[]) {
  try {
    const output = execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('release version verification', () => {
  it('accepts a tag that matches package.json and both lockfile version fields', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.19' });

    const result = runScript(verifyScript, ['--root', root, '--tag', 'v1.0.19']);

    expect(result.status).toBe(0);
    expect(result.output).toContain('matches package.json and package-lock.json');
  });

  it('rejects a tag that does not match package.json', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.17' });

    const result = runScript(verifyScript, ['--root', root, '--tag', 'v1.0.18']);

    expect(result.status).toBe(1);
    expect(result.output).toContain('package.json version is 1.0.17 but the tag is v1.0.18');
    expect(result.output).toContain('The tag was not moved');
  });

  it('rejects a stale lockfile even when package.json matches', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.19', lock: '1.0.18', lockRoot: '1.0.18' });

    const result = runScript(verifyScript, ['--root', root, '--tag', 'v1.0.19']);

    expect(result.status).toBe(1);
    expect(result.output).toContain('package-lock.json top-level version is 1.0.18');
    expect(result.output).toContain('packages[""].version is 1.0.18');
  });

  it('rejects a stale lockfile without requiring a tag', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.19', lock: '1.0.18', lockRoot: '1.0.18' });

    const result = runScript(verifyScript, ['--root', root]);

    expect(result.status).toBe(1);
    expect(result.output).toContain('package-lock.json top-level version is 1.0.18 but package.json version is 1.0.19');
    expect(result.output).toContain('Bump package.json and package-lock.json together');
  });

  it('accepts consistent versions without requiring a tag', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.19' });

    const result = runScript(verifyScript, ['--root', root]);

    expect(result.status).toBe(0);
    expect(result.output).toContain('agree on version 1.0.19');
  });

  it('rejects malformed release tags', () => {
    const root = makeTempDir();
    writeProject(root, { package: '1.0.19' });

    const result = runScript(verifyScript, ['--root', root, '--tag', 'release-1.0.19']);

    expect(result.status).toBe(1);
    expect(result.output).toContain('is not a release tag of the form vMAJOR.MINOR.PATCH');
  });
});

describe('release workflow', () => {
  it('finds existing draft releases through gh release view before creating one', () => {
    const workflow = readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');

    expect(workflow).toContain('if release_json="$(gh release view "$RELEASE_TAG"');
    expect(workflow).toContain('--json isDraft');
    expect(workflow).toContain('gh release upload "$RELEASE_TAG"');
    expect(workflow).toContain('--draft=false');
    expect(workflow).not.toMatch(/gh api[^\n]*\/releases\/tags\//);
  });

  it('auto-bumps and dispatches release.yml on desktop path changes while ignoring cloud and docs', () => {
    const workflow = readFileSync(path.join(repoRoot, '.github', 'workflows', 'auto-release.yml'), 'utf8');

    expect(workflow).toContain("- 'src/**'");
    expect(workflow).toContain("- 'electron-builder.yml'");
    expect(workflow).not.toContain("'cloud/**'");
    expect(workflow).not.toContain("'docs/**'");
    expect(workflow).toContain('[skip release]');
    expect(workflow).toContain('npm version patch');
    expect(workflow).toContain('gh workflow run release.yml --ref main -f tag="$RELEASE_TAG"');
  });
});

describe('release checksum generation', () => {
  it('writes deterministic SHA-256 checksums for every installer only', () => {
    const root = makeTempDir();
    const releaseDir = path.join(root, 'release');
    mkdirSync(releaseDir);

    const files: Record<string, string> = {
      'BushiBooks-1.0.19-arm64.dmg': 'mac dmg bytes',
      'BushiBooks-1.0.19-arm64-mac.zip': 'mac zip bytes',
      'BushiBooks-Setup-1.0.19.exe': 'windows bytes',
      'latest-mac.yml': 'not an installer',
    };
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(path.join(releaseDir, name), content);
    }

    const output = path.join(root, 'SHA256SUMS.txt');
    const result = runScript(checksumScript, [
      '--dir',
      releaseDir,
      '--output',
      output,
      '--require',
      'dmg zip exe',
    ]);

    expect(result.status).toBe(0);

    const lines = readFileSync(output, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines.some((line) => line.endsWith('latest-mac.yml'))).toBe(false);

    for (const [name, content] of Object.entries(files)) {
      if (!/\.(dmg|zip|exe)$/.test(name)) continue;
      const digest = createHash('sha256').update(content).digest('hex');
      expect(lines).toContain(`${digest}  ${name}`);
    }
  });

  it('fails loudly when a platform installer is missing', () => {
    const root = makeTempDir();
    const releaseDir = path.join(root, 'release');
    mkdirSync(releaseDir);
    writeFileSync(path.join(releaseDir, 'BushiBooks-Setup-1.0.19.exe'), 'windows bytes');

    const output = path.join(root, 'SHA256SUMS.txt');
    const result = runScript(checksumScript, [
      '--dir',
      releaseDir,
      '--output',
      output,
      '--require',
      'dmg zip exe',
    ]);

    expect(result.status).toBe(1);
    expect(result.output).toContain('Missing required installer type(s): dmg, zip');
  });
});
