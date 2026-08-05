# sourcify-recon

Keyless triage for verified smart contracts. Give it a deployed address; it pulls
the verified source from [Sourcify](https://sourcify.dev) (no API key, no account)
and tells you **where to look first** — the state-changing entry points, the
`delegatecall` / assembly / signature-handling hot spots, the functions with no
access-control modifier.

It does not find bugs for you. It points. Proof is a running PoC, never a grep hit.

## Usage

```bash
node recon.mjs <chain> <address> [--save] [--follow]
```

- `chain`: `ethereum` · `optimism` · `base` · `arbitrum` · `polygon` · `bsc` · or a raw chain id
- `--save`: write the source tree + `report.json` under `out/<chainId>-<address>/`
- `--follow`: if the address is a proxy, resolve the implementation and analyse *that*

```bash
node recon.mjs ethereum 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
```

### Proxies

Point it at a proxy and you'd be reading the shell — `delegatecall`, `admin`, `upgradeTo` —
while every bug you care about lives in the implementation. Without `--follow` the tool says so:

```
⚠ Sieht nach einer PROXY-Hülle aus — die Logik liegt woanders.
```

With `--follow` it resolves the implementation itself and analyses the logic contract:

```bash
node recon.mjs ethereum 0xCEDa2d856238aA0D12f6329de20B9115f07C366d --follow
#   Proxy erkannt (EIP-1967) → Implementation 0xebb2b667…
#   EthenaARM — 1689 LoC, 78 state-changing entry points
```

Handles EIP-1967 (including beacon proxies, which need a second hop), the OpenZeppelin
legacy slot, and `implementation()` / `getImplementation()` getters. Keyless — public RPCs,
no API key.

## What it flags

| Signal | Why it matters |
|---|---|
| Unguarded entry points | State-changing `external`/`public` fns with no `only*` / `nonReentrant` modifier |
| `delegatecall` | Storage collision, arbitrary execution |
| inline `assembly` | Manual memory/return handling — high bug density |
| `ecrecover` / `encodePacked` | Signature replay, malleability, hash collisions |
| low-level `.call` | Unchecked returns, reentrancy windows |
| `tx.origin` | Phishing-prone auth |
| `unchecked` blocks | Deliberately disabled overflow checks |
| `block.timestamp` / randomness | Miner/sequencer-manipulable |

## Limitations

Regex-based, deliberately. It reads Solidity as text, so it will miss things a real
AST pass would catch and will occasionally over-flag. That's an acceptable trade for
a fast, zero-dependency first pass whose only job is to rank files by where your
reading time is best spent. The verdict always comes from reading the code and
proving the path with a test.

## License

MIT
