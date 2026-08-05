#!/usr/bin/env node
// recon.mjs — CLI: verifizierten Contract-Source ziehen + Audit-Triage.
//
//   node recon.mjs <chain> <address> [--save]
//
// chain: ethereum | optimism | base | arbitrum | polygon | bsc | <chainId>
// --save: Source-Dateien + report.json unter out/<chain>-<address>/ ablegen.
//
// Kein API-Key, kein Account. Quelle: Sourcify (keyless).

import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchSource } from "./src/fetch.mjs";
import { analyze } from "./src/analyze.mjs";

const __dir = dirname(fileURLToPath(import.meta.url));

function usage() {
  console.log("Usage: node recon.mjs <chain> <address> [--save]");
  console.log("  chain: ethereum|optimism|base|arbitrum|polygon|bsc|<id>");
  process.exit(1);
}

const args = process.argv.slice(2);
const save = args.includes("--save");
const [chain, address] = args.filter((a) => !a.startsWith("--"));
if (!chain || !address || !/^0x[0-9a-fA-F]{40}$/.test(address)) usage();

const bar = "─".repeat(64);

try {
  process.stderr.write(`Ziehe verifizierten Source für ${address} (${chain}) …\n`);
  const src = await fetchSource(chain, address);
  const { summary, files } = analyze(src.sources);

  console.log(bar);
  console.log(`  ${src.name || "(unbenannt)"}  —  ${address}`);
  console.log(`  chain ${src.chainId} · match: ${src.match} · solc ${src.compilerVersion || "?"}`);
  console.log(bar);
  console.log(`  App-Dateien   : ${summary.appFileCount} (${summary.appLoc} LoC)`);
  console.log(`  Entry-Points  : ${summary.totalEntryPoints} state-ändernd`);
  console.log(`  davon ohne Access-Modifier: ${summary.unguardedEntryPoints}  <-- zuerst lesen`);
  const pt = Object.entries(summary.patternTotals).sort((a, b) => b[1] - a[1]);
  if (pt.length) console.log(`  Muster        : ${pt.map(([k, n]) => `${k}×${n}`).join("  ")}`);
  console.log(bar);
  console.log("  Dateien nach Audit-Priorität (Score):\n");

  for (const f of files.filter((x) => x.category === "app").slice(0, 12)) {
    console.log(`  [${String(f.score).padStart(5)}]  ${f.path}  (${f.loc} LoC)`);
    if (f.unguardedEntryPoints.length)
      console.log(`           ungeschützt: ${f.unguardedEntryPoints.slice(0, 6).join(", ")}` +
        (f.unguardedEntryPoints.length > 6 ? " …" : ""));
    const topHits = f.hits
      .filter((h) => h.weight >= 3)
      .slice(0, 4)
      .map((h) => `${h.key}@${h.line}`);
    if (topHits.length) console.log(`           heiß: ${topHits.join(", ")}`);
  }
  console.log(bar);
  console.log("  Treffer sind Lesehinweise, kein Beweis. Beweis = lauffähiger PoC.");
  console.log(bar);

  if (save) {
    const dir = join(__dir, "out", `${src.chainId}-${address.toLowerCase()}`);
    for (const [p, content] of Object.entries(src.sources)) {
      const safe = p.replace(/[<>:"|?*]/g, "_");
      const fp = join(dir, "sources", safe);
      await mkdir(dirname(fp), { recursive: true });
      await writeFile(fp, content);
    }
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "report.json"), JSON.stringify({ meta: src.name, address, summary, files }, null, 2));
    console.log(`  Gespeichert: ${dir}`);
  }
} catch (e) {
  console.error(`\n  Fehler: ${e.message}\n`);
  process.exit(1);
}
