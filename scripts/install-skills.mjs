#!/usr/bin/env node
/**
 * Copy skills/agentic-discussion/* to every detected harness skill directory on this machine:
 *   - Claude Code: ~/.claude/skills/agentic-discussion/
 *   - Codex CLI:   ~/.codex/skills/agentic-discussion/
 *   - Antigravity: ~/.gemini/config/skills/agentic-discussion/
 *
 * Usage:
 *   npm run skills:install
 *   npm run skills:install -- --dry-run
 */
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_SKILL_DIR = resolve(SCRIPT_DIR, '../skills/agentic-discussion');

const HARNESS_SKILL_DIRS = [
  { name: 'Claude Code', baseDir: join(homedir(), '.claude'), skillsDir: join(homedir(), '.claude', 'skills') },
  { name: 'Codex CLI', baseDir: join(homedir(), '.codex'), skillsDir: join(homedir(), '.codex', 'skills') },
  {
    name: 'Antigravity',
    baseDir: join(homedir(), '.gemini', 'config'),
    skillsDir: join(homedir(), '.gemini', 'config', 'skills'),
  },
];

function parseArgs(argv) {
  let dryRun = false;
  for (const flag of argv) {
    if (flag === '--dry-run') {
      dryRun = true;
    } else if (flag === '--help' || flag === '-h') {
      console.log('Usage: npm run skills:install -- [--dry-run]');
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return { dryRun };
}

function main() {
  const { dryRun } = parseArgs(process.argv.slice(2));

  if (!existsSync(REPO_SKILL_DIR)) {
    throw new Error(`Skill directory not found: ${REPO_SKILL_DIR}`);
  }

  const files = readdirSync(REPO_SKILL_DIR).sort();
  const targets = HARNESS_SKILL_DIRS.filter((entry) => existsSync(entry.baseDir)).map((entry) => ({
    name: entry.name,
    targetDir: join(entry.skillsDir, 'agentic-discussion'),
  }));

  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, sourceDir: REPO_SKILL_DIR, files, targets }, null, 2));
    return;
  }

  if (targets.length === 0) {
    console.log('No supported harness directories found (~/.claude, ~/.codex, ~/.gemini/config).');
    return;
  }

  for (const target of targets) {
    mkdirSync(target.targetDir, { recursive: true });
    cpSync(REPO_SKILL_DIR, target.targetDir, { recursive: true });
    console.log(`Installed ${files.length} file(s) for ${target.name}: ${target.targetDir}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
