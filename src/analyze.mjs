// analyze.mjs — pragmatische Audit-Triage über verifizierten Solidity-Source.
//
// Bewusst regex-basiert: das Ziel ist NICHT Beweis, sondern schnelles Zeigen,
// WO im Code man genau hinsehen muss. Jeder Treffer ist ein Lesehinweis,
// kein Finding. Bewiesen wird ausschließlich per lauffähigem PoC.

const stripComments = (s) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, "") // Block-Kommentare
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1"); // Zeilen-Kommentare (nicht http://)

// Zeilennummer eines Regex-Treffers im Originaltext.
function lineOf(src, index) {
  return src.slice(0, index).split("\n").length;
}

// Muster, die erfahrungsgemäß Bug-Klassen markieren.
const PATTERNS = [
  { key: "delegatecall", re: /\.delegatecall\s*\(/g, weight: 5,
    note: "delegatecall — Storage-Kollision / beliebige Code-Ausführung prüfen" },
  { key: "lowlevel_call", re: /\.call\s*(\{[^}]*\})?\s*\(/g, weight: 3,
    note: "low-level call — Rückgabewert geprüft? Reentrancy-Fenster?" },
  { key: "selfdestruct", re: /\bselfdestruct\s*\(/g, weight: 5,
    note: "selfdestruct — wer darf das auslösen?" },
  { key: "assembly", re: /\bassembly\s*\{/g, weight: 3,
    note: "inline assembly — Speicher/Rückgabe manuell, hohe Bug-Dichte" },
  { key: "tx_origin", re: /\btx\.origin\b/g, weight: 4,
    note: "tx.origin — Auth über tx.origin ist phishing-anfällig" },
  { key: "unchecked", re: /\bunchecked\s*\{/g, weight: 2,
    note: "unchecked-Block — Over/Underflow bewusst deaktiviert" },
  { key: "ecrecover", re: /\becrecover\s*\(/g, weight: 4,
    note: "ecrecover — Signatur-Replay, malleability, v/s-Bereich, Null-Adresse" },
  { key: "block_time_rand", re: /\bblock\.(timestamp|number|prevrandao|difficulty)\b/g, weight: 2,
    note: "block-Werte — als Zufall/Deadline manipulierbar durch Miner/Sequencer" },
  { key: "transfer_hook", re: /\.(transfer|transferFrom|safeTransfer|safeTransferFrom)\s*\(/g, weight: 1,
    note: "Token-Transfer — Reentrancy via Hook (ERC777/ERC721) / fee-on-transfer?" },
  { key: "approve", re: /\.approve\s*\(/g, weight: 1,
    note: "approve — Race / fehlende Reset-auf-0 / unendliche Allowance?" },
  { key: "encodePacked", re: /abi\.encodePacked\s*\(/g, weight: 2,
    note: "encodePacked — Hash-Kollision bei dyn. Typen (Signaturen!)" },
  { key: "create2", re: /\bcreate2\b|new\s+\w+\{[^}]*salt/g, weight: 2,
    note: "create2 — Adress-Reuse nach selfdestruct?" },
];

// Grobe Extraktion externer/öffentlicher Funktionen samt Sichtbarkeit,
// State-Mutability und Modifiern. Entry-Points ohne Access-Modifier sind
// die erste Leseadresse.
function extractFunctions(src) {
  const re =
    /function\s+(\w+)\s*\(([^)]*)\)\s*([^\{;]*?)(\{|;)/g;
  const out = [];
  let m;
  while ((m = re.exec(src))) {
    const [, name, params, tail] = m;
    const vis =
      (tail.match(/\b(external|public|internal|private)\b/) || [])[1] || "public?";
    if (vis === "internal" || vis === "private") continue; // Entry-Points interessieren
    const mutability =
      (tail.match(/\b(view|pure|payable)\b/) || [])[1] || "nonpayable";
    if (mutability === "view" || mutability === "pure") continue; // nur State-ändernde
    const mods = (tail.match(/\b(only\w+|nonReentrant|whenNotPaused|\w*[Oo]nly\w*)\b/g) || []);
    out.push({
      name,
      line: lineOf(src, m.index),
      visibility: vis,
      payable: mutability === "payable",
      modifiers: [...new Set(mods)],
      guarded: mods.length > 0,
    });
  }
  return out;
}

const isTest = (path) =>
  /(^|\/)(test|tests|mock|mocks|script)s?\//i.test(path) ||
  /\.(t|s)\.sol$/i.test(path) ||
  /(Test|Mock|Script)\.sol$/.test(path);

const isLib = (path) =>
  /(^|\/)(lib|node_modules)\//i.test(path) ||
  /@openzeppelin|@?solmate|forge-std|@uniswap|@chainlink/i.test(path);

// Analysiert einen Satz Source-Dateien und liefert eine priorisierte Übersicht.
export function analyze(sources) {
  const files = [];
  for (const [path, raw] of Object.entries(sources)) {
    if (!path.endsWith(".sol")) continue;
    const category = isTest(path) ? "test" : isLib(path) ? "lib" : "app";
    const clean = stripComments(raw);

    const hits = [];
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(clean))) {
        hits.push({ key: p.key, note: p.note, weight: p.weight, line: lineOf(raw, m.index) });
      }
    }

    const functions = category === "app" ? extractFunctions(clean) : [];
    const unguarded = functions.filter((f) => !f.guarded);

    const score =
      (category === "app" ? 1 : category === "lib" ? 0.05 : 0) *
      (hits.reduce((a, h) => a + h.weight, 0) + unguarded.length * 2);

    files.push({
      path,
      category,
      loc: raw.split("\n").length,
      hits,
      functions,
      unguardedEntryPoints: unguarded.map((f) => `${f.name}${f.payable ? " [payable]" : ""} @${f.line}`),
      score: Number(score.toFixed(1)),
    });
  }

  files.sort((a, b) => b.score - a.score);

  const appFiles = files.filter((f) => f.category === "app");
  const summary = {
    fileCount: files.length,
    appFileCount: appFiles.length,
    appLoc: appFiles.reduce((a, f) => a + f.loc, 0),
    totalEntryPoints: appFiles.reduce((a, f) => a + f.functions.length, 0),
    unguardedEntryPoints: appFiles.reduce((a, f) => a + f.unguardedEntryPoints.length, 0),
    patternTotals: {},
  };
  for (const f of appFiles)
    for (const h of f.hits)
      summary.patternTotals[h.key] = (summary.patternTotals[h.key] || 0) + 1;

  return { summary, files };
}
