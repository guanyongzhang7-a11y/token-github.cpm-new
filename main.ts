// Token Launch Radar — the entry program (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, prices every pre-token protocol that is not a product
// of a token that already trades (lib/model.ts), and hands in:
//   board.json    the ranked board: implied value and a farm plan for every row
//   data.js       the same board, compact, for the dashboard to read with no network
//   dashboard/    the static page (copied from this repository)
//   screenshots/  the board, a detail view and a filtered view (copied from this repository)
//   dossier.json  the judge's summary, written by vendor/makefun-board.ts from the above
//
// In the grader the snapshot is /input/snapshot.json and the output is /output. Outside it:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The dossier's text cap, as the gate rebuilds it: the one number that shapes its bytes. */
const TEXT_MAX_BYTES = 65_536;

/** A `--name value` or `--name=value` argument, or the fallback when absent. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile} (pass --input <file|dir> or mount /input)\n`);
  process.exit(2);
}
const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snapshot);
const issue = boardIssue(radar.rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: refusing to write a board the gate rejects: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: radar.rows })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a directory's plain files (no dotfiles, no nesting) into the output; returns the names. */
function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

const pageFiles = copyFlat(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyFlat(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images; hand in 3 (board, detail, filtered)\n`);
  process.exit(1);
}

// Written last, from the finished output, so it describes the bytes actually handed in.
const dossier = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
});
if (dossier.length > 1_572_864) {
  process.stderr.write(`token radar: dossier.json would be ${dossier.length} bytes, past the 1.5 MiB gate cap (shrink the screenshots)\n`);
  process.exit(1);
}
writeFileSync(join(outDir, 'dossier.json'), dossier);

process.stdout.write(
  `token radar: scanned ${radar.scanned} protocols, ${radar.pre_token} record no token, board ranks ${radar.board_size} (watchlist ${radar.watchlist_size}/${radar.watchlist_size} covered)\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length} images), dossier.json in ${outDir}\n`,
);
