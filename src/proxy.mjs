// proxy.mjs — Proxy erkennen und die Implementierungsadresse auflösen.
//
// Warum: Bei einem Proxy ist der verifizierte Source nur die Hülle (delegatecall,
// admin, upgradeTo). Die eigentliche Logik — und damit jeder Bug — sitzt in der
// Implementation. Ohne diesen Schritt auditiert man die falsche Datei.
//
// Keyless: nutzt öffentliche RPCs, kein API-Key.

const RPCS = {
  1: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  10: ["https://optimism-rpc.publicnode.com"],
  56: ["https://bsc-rpc.publicnode.com"],
  137: ["https://polygon-bor-rpc.publicnode.com"],
  8453: ["https://base-rpc.publicnode.com"],
  42161: ["https://arbitrum-one-rpc.publicnode.com"],
};

// Bekannte Storage-Slots, in denen Proxies ihre Implementation ablegen.
const SLOTS = {
  // EIP-1967: keccak256("eip1967.proxy.implementation") - 1
  "EIP-1967": "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc",
  // EIP-1967 beacon: keccak256("eip1967.proxy.beacon") - 1
  "EIP-1967-beacon": "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50",
  // OpenZeppelin legacy: keccak256("org.zeppelinos.proxy.implementation")
  "OZ-legacy": "0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3",
};

async function rpc(chainId, method, params) {
  const urls = RPCS[chainId];
  if (!urls) return null;
  for (const url of urls) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = await r.json();
      if (j && j.result !== undefined) return j.result;
    } catch {
      /* nächster RPC */
    }
  }
  return null;
}

const isZero = (a) => !a || /^0x0{40}$/i.test(a);
const slotToAddr = (word) =>
  word && word.length >= 42 ? "0x" + word.slice(-40) : null;

/// Versucht, hinter einer Adresse eine Implementation zu finden.
/// Liefert { isProxy, implementation, kind } — implementation ist null, wenn keiner gefunden.
export async function resolveImplementation(chainId, address) {
  // 1. Standard-Storage-Slots durchprobieren
  for (const [kind, slot] of Object.entries(SLOTS)) {
    const word = await rpc(chainId, "eth_getStorageAt", [address, slot, "latest"]);
    const addr = slotToAddr(word);
    if (addr && !isZero(addr)) {
      // Beacon: der Slot zeigt auf den Beacon, nicht auf die Impl — noch ein Hop.
      if (kind === "EIP-1967-beacon") {
        const beaconImpl = await rpc(chainId, "eth_call", [
          { to: addr, data: "0x5c60da1b" }, // implementation()
          "latest",
        ]);
        const bAddr = slotToAddr(beaconImpl);
        if (bAddr && !isZero(bAddr)) {
          return { isProxy: true, implementation: bAddr, kind: "EIP-1967 beacon" };
        }
      }
      return { isProxy: true, implementation: addr, kind };
    }
  }

  // 2. Getter-Fallback: implementation() bzw. getImplementation()
  for (const [sig, name] of [
    ["0x5c60da1b", "implementation()"],
    ["0xaaf10f42", "getImplementation()"],
  ]) {
    const res = await rpc(chainId, "eth_call", [{ to: address, data: sig }, "latest"]);
    const addr = slotToAddr(res);
    if (addr && !isZero(addr)) {
      return { isProxy: true, implementation: addr, kind: `getter ${name}` };
    }
  }

  return { isProxy: false, implementation: null, kind: null };
}

/// Heuristik auf dem bereits geholten Source: sieht das nach einer Proxy-Hülle aus?
/// Nützlich, wenn kein RPC verfügbar ist.
export function looksLikeProxySource(sources) {
  const all = Object.entries(sources)
    .filter(([p]) => p.endsWith(".sol"))
    .map(([, c]) => c)
    .join("\n");
  const hasDelegate = /\.delegatecall\s*\(|delegatecall\s*\(/.test(all);
  const hasUpgrade = /function\s+upgradeTo|_setImplementation|ERC1967/.test(all);
  return hasDelegate && hasUpgrade;
}
