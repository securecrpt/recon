// fetch.mjs — verifizierten Contract-Source keyless über Sourcify ziehen.
// Kein API-Key, kein Account, kostenlos. Fällt auf Sourcify v1 zurück,
// falls v2 einen Contract (noch) nicht kennt.

const CHAINS = {
  ethereum: 1, mainnet: 1,
  optimism: 10,
  bsc: 56,
  polygon: 137,
  base: 8453,
  arbitrum: 42161,
};

export function chainId(name) {
  const id = CHAINS[String(name).toLowerCase()] ?? Number(name);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`Unbekannte Chain: ${name}`);
  return id;
}

async function j(url) {
  const r = await fetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status} bei ${url}`);
  return r.json();
}

// Liefert { address, chainId, match, name, compilerVersion, sources: {path: content} }
export async function fetchSource(chain, address) {
  const cid = chainId(chain);
  const addr = address.trim();

  // v2 zuerst — strukturierte Antwort inkl. Metadaten
  try {
    const d = await j(
      `https://sourcify.dev/server/v2/contract/${cid}/${addr}?fields=all`
    );
    if (d && d.sources && Object.keys(d.sources).length) {
      const sources = {};
      for (const [p, v] of Object.entries(d.sources)) {
        sources[p] = typeof v === "string" ? v : v.content ?? "";
      }
      return {
        address: addr,
        chainId: cid,
        match: d.match ?? "unknown",
        name: d.compilation?.name ?? null,
        compilerVersion: d.compilation?.compilerVersion ?? null,
        sources,
      };
    }
  } catch (_) {
    /* fällt auf v1 zurück */
  }

  // v1-Fallback: files-Endpoint (full_match, dann partial_match)
  for (const kind of ["full_match", "partial_match"]) {
    try {
      const files = await j(
        `https://sourcify.dev/server/files/any/${cid}/${addr}`
      ).catch(() => null);
      if (files && Array.isArray(files.files)) {
        const sources = {};
        for (const f of files.files) {
          if (f.name && f.name.endsWith(".sol")) sources[f.path || f.name] = f.content;
        }
        if (Object.keys(sources).length) {
          return {
            address: addr,
            chainId: cid,
            match: files.status || kind,
            name: null,
            compilerVersion: null,
            sources,
          };
        }
      }
    } catch (_) {
      /* nächste Variante */
    }
  }

  throw new Error(
    `Kein verifizierter Source auf Sourcify für ${addr} (chain ${cid}). ` +
      `Contract evtl. nicht verifiziert oder nur auf dem nativen Explorer.`
  );
}
