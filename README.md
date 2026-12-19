# GuardRailPay

**The non-custodial USDG spending firewall for AI agents on Robinhood
Chain — hard onchain velocity caps, merchant allowlists, and an instant
kill-switch, so you can automate bills, APIs, and RWA DCA without ever
risking a wallet drain.**

**Live demo:** https://ajfaysal.github.io/guardrailpay/ — read-only onchain
proof mode plus a full interactive console (fund, set policy, honest-vs-rogue
simulator, kill-switch) on Robinhood Chain Testnet.

GuardRailPay is a vault that lets you fund AI agents with USDG while the
chain itself enforces the rules: per-transaction caps, a rolling velocity
cap, recipient allowlists, session expiry, timelocked limit increases, and
a pause-only guardian. The agent holds a scoped session key; it can only
ever spend inside the policy you set onchain. If the agent goes rogue — or
its key leaks — the worst case is bounded by the policy, and you can freeze
it in one transaction.

Built by DevFaysal.

## Why GuardRailPay

- **Zero smart-account migration friction.** Works today with any EOA,
  embedded wallet, or smart account (EIP-712 signed intents + ERC-1271)
  without forcing users onto a new bundler or account-abstraction stack.
- **Financial-risk invariants, not coarse selector permissions.** Generic
  session keys allow "call transfer." GuardRailPay enforces continuous
  financial risk bounds: per-tx cap + rolling 24h velocity cap + strict
  target allowlist + timelocked limit increases + instant guardian pause
  with guaranteed owner withdrawal.
- **Native fit for Robinhood Chain + USDG.** Built directly around
  Robinhood Chain's retail and RWA finance thesis and USDG payments, with
  zero-jargon consumer UX and verifiable onchain security proofs (fuzz +
  invariant suites, static analysis).

## Roles

- **Owner** — holds the funds, sets the policy, can pause, revoke, or
  withdraw at any moment. Funds can never be trapped.
- **Agent** — a session key that can pay only inside the owner's policy,
  directly or via signed payment intents any relayer may submit.
- **Guardian** (optional) — a watchtower address that can *only* pause the
  owner's agents. It cannot unpause, withdraw, or change policy.
- **Vault** — the contract that checks every rule onchain before any token
  moves. No offchain server decides whether a payment is allowed.

## Architecture

```mermaid
flowchart LR
    subgraph Owner["Owner (human)"]
        O[Owner wallet]
        G[Guardian watchtower]
    end
    subgraph Agents["Agents (session keys)"]
        A1[API agent]
        A2[DCA agent]
    end
    subgraph Vault["AgentPolicyVault"]
        P[Policy engine<br/>caps · bucket · allowlist · timelock · pause]
        B[(Per-owner balances)]
    end
    T[USDG token]
    R1[CloudAPI]
    R2[RWA-DCA]
    RL[Relayer]

    O -- deposit / withdraw --> Vault
    O -- register · schedule · pause · revoke --> P
    G -- guardianPause --> P
    A1 -- agentPay --> P
    A2 -- signed intent --> RL
    RL -- agentPayWithSignature --> P
    P -- checks pass --> B
    B -- transfer --> R1
    B -- transfer --> R2
    Vault --- T
```

## Policy model

Each `(owner, agent)` pair has an independent policy:

| Field          | Meaning                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| `maxPerTx`     | Hard cap on a single payment.                                           |
| `dailyCap`     | Token-bucket capacity: maximum burst, refilling at `dailyCap` per 24h.  |
| `bucketTokens` | Tokens available at `lastRefill`; live availability adds accrued refill. |
| `nonce`        | Next expected nonce for signed payment intents.                         |
| `expiry`       | Session expiry; valid while `block.timestamp <= expiry`.                |
| `active`       | `false` after `revokeAgent`; re-registering reactivates.                |
| allowlist      | Per-agent recipients, scoped to the agent's current epoch (see below).  |

A payment (direct or signed) evaluates, in order:

1. Owner not paused (owner or guardian kill-switch)
2. Agent active for that owner
3. Session not expired
4. Amount non-zero, target non-zero
5. `amount <= maxPerTx`
6. Target on the agent's allowlist (current epoch)
7. Token bucket holds at least `amount` (rolling velocity cap)
8. Owner balance covers the amount

Any violation reverts with a descriptive custom error (for example
`ExceedsPerTxCap(500000000, 25000000)`) and changes no state. The
`checkPolicy` view runs the identical checks offchain so agents and UIs can
pre-flight a payment and surface the exact reason it would fail. On
success, the bucket and the owner's balance are debited *before* the token
transfer (checks-effects-interactions), and every fund-moving entry point
is reentrancy-guarded.

### Rolling velocity cap (token bucket)

The daily cap is a token bucket, not a fixed window: capacity `dailyCap`,
refill `dailyCap / 86400` per second, computed with a local overflow-safe
decomposition (`whole * elapsed + floor(rem * elapsed / 86400)`) and
floored (rounding favours the vault). Spend over any interval of length T
is bounded by `dailyCap + dailyCap * T / 86400`, so there is no window
boundary to straddle — the classic "spend the full cap at 23:59 and again
at 00:00" doubling is impossible (regression-tested).

### Timelocked increases, instant decreases

Raising `maxPerTx` or `dailyCap`, extending a live session, or adding a
target schedules the change; it takes effect after `INCREASE_DELAY`
(24 hours) via `executePendingIncrease` / `activateTarget` (permissionless
execution; the owner can cancel any time before). Decreases, target
removals, pauses, and revocations apply instantly. A brand-new agent
starts immediately; reviving an expired or revoked agent applies instantly
at no more than its previous caps, with any excess scheduled.

### Allowlist epochs

Revoking an agent increments its allowlist epoch and signature nonce and
clears any scheduled increase. Allowlist entries and scheduled target
additions from before the revocation belong to the old epoch and can never
be inherited or activated by a re-registered agent.

### Signed payment intents

`agentPayWithSignature` accepts an EIP-712 `PaymentIntent(owner, agent,
target, amount, nonce, deadline)` signed by the agent under this vault's
domain (bound to the deployment chain and contract address). Any relayer
may submit; the relayer cannot alter amount, target, or owner. EOA
signatures and ERC-1271 contract signers are both accepted. The owner or
the agent can `cancelNonce` to invalidate outstanding intents. All policy
checks apply identically to direct payments.

### Deposits

Deposits credit the amount actually received (balance-delta accounting),
so fee-on-transfer tokens credit net of their fee and the ledger always
matches the vault's holdings. A deposit that delivers zero reverts.

## Contracts

| Contract           | Purpose                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `AgentPolicyVault` | Policy engine + per-owner balances. Immutable token address.            |
| `MockUSDG`         | Testnet-only 6-decimal ERC-20 stand-in for USDG with a public faucet.   |

### Robinhood Chain Testnet (chain ID 46630)

Deployed and proof-verified onchain. The contracts are compiled for
`evm_version = "cancun"`; opcode compatibility on chain 46630 was verified
at first broadcast — deployment, deposits, payments (including the
storage-based reentrancy guard (`ReentrancyGuard`)), pauses and withdrawals all executed
successfully, so no `shanghai` fallback was needed.

- Deployer / owner: `0xCCB4b8Bede9F677ad29efF64151A13316425C1C0`
- Agent session key: `0xc4710a39DD890eeaD928Df66038189E715ff89EA`
- MockUSDG: [`0x44cf0d947b7f23e6c4e2a13919f4ba2888bb2c0b`](https://explorer.testnet.chain.robinhood.com/address/0x44cf0d947b7f23e6c4e2a13919f4ba2888bb2c0b)
- AgentPolicyVault: [`0xe3f579afe00fc3ecb5d1d86f190b22dc260335e4`](https://explorer.testnet.chain.robinhood.com/address/0xe3f579afe00fc3ecb5d1d86f190b22dc260335e4)
- Explorer: https://explorer.testnet.chain.robinhood.com

Proof sequence executed on testnet with `script/proof.sh` (deposit 1,000
mUSDG; policy 25/tx, 100 rolling 24h, allowlist [CloudAPI, RWA-DCA],
7-day expiry):

- MockUSDG deploy: [`0xd7f4a780…e100493`](https://explorer.testnet.chain.robinhood.com/tx/0xd7f4a7805856d8db562dad491dc3b907c9067a033ccb7ea0c741e4546e100493)
- AgentPolicyVault deploy: [`0x7b1f5a21…df46ac`](https://explorer.testnet.chain.robinhood.com/tx/0x7b1f5a2145831dcfbf610fb14aa2c7d21b19c70aa0e67c166a69410c8edf46ac)
- Deposit 1,000 mUSDG: [`0xff638ba0…f3b082`](https://explorer.testnet.chain.robinhood.com/tx/0xff638ba0b2f46be855e7af0b49323e4ea9d100b630419a92277ab3f4b2f3b082)
- Register agent: [`0x5a85f5ef…512d49`](https://explorer.testnet.chain.robinhood.com/tx/0x5a85f5effa60293d6fbde1dc549a2712f924b97f2a4a162a3ee7600555512d49)
- Honest 10 mUSDG payment — owner balance 990, remaining allowance 90:
  [`0x8f361fd6…fd65c`](https://explorer.testnet.chain.robinhood.com/tx/0x8f361fd6bf1065b8ff57c310f7b473ad8276dbfd3dfb63db1d6ed229b44fd65c)
- Rogue 500 mUSDG drain — reverted `ExceedsPerTxCap(500000000, 25000000)`:
  [`0x4b348e90…e786f`](https://explorer.testnet.chain.robinhood.com/tx/0x4b348e900eac63f43adf92c3bd0764284223f1a3b2c0fec420cf97cae19e786f)
- Off-allowlist payment — reverted `TargetNotAllowed`:
  [`0x1ae9ac5d…e6267`](https://explorer.testnet.chain.robinhood.com/tx/0x1ae9ac5d36ae2c2e95b85c2b8e8383d8e84c2a32ce9dd77231ad1566182e6267)
- Emergency freeze: [`0xa5226218…a8a4`](https://explorer.testnet.chain.robinhood.com/tx/0xa522621846a062badd2bed4d358b899e4988577530f7892248a0dbdf8ae1a8a4)
- Valid 5 mUSDG while frozen — reverted `OwnerPaused`:
  [`0x48b2781e…2bbe`](https://explorer.testnet.chain.robinhood.com/tx/0x48b2781ee383d576382624e47f32475f5ae1f46c969baf45a245187a70942bbe)
- Owner withdrew 990 mUSDG while paused:
  [`0xd930295a…89aba`](https://explorer.testnet.chain.robinhood.com/tx/0xd930295a373474d5ea2da8147bef915eb4ec3c7001f73f5a216540e06dd89aba)
  Final state: CloudAPI 10 mUSDG, owner vault balance 0, owner paused.

### Local proof run (Anvil, chain 31337)

The full demo sequence was executed end-to-end against a local chain with
the same scripts used for testnet (`script/proof.sh`):

- MockUSDG: `0x5FbDB2315678afecb367f032d93F642f64180aa3`
- AgentPolicyVault: `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`
- Honest payment (10 mUSDG): `0x5bdead54cb6b26bed99352d7f1add761618999ab4a7a26477416a7b5b13e75e0`
  — owner balance 990 mUSDG, remaining allowance 90 mUSDG.
- Rogue 500 mUSDG drain — reverted `ExceedsPerTxCap(500000000, 25000000)`:
  `0x0536cef495d943f453eb713170be52c745e0827f1f5ca39ae98c32a45a1d8438`
- Off-allowlist payment — reverted `TargetNotAllowed`:
  `0xf78bc53c73a175409c821a6ecf76c6b227293bb5162a6ce2365a239355754979`
- Freeze, then a valid 5 mUSDG payment — reverted `OwnerPaused`:
  `0xd46292fc536ca0a5456e7ec6eb8f963852474bd46d14519626ce7dfbced462e3`
- Owner withdrew 990 mUSDG while paused:
  `0xf166c5be5f94e0be7e000608445c199dd763e102808ab9432db939de0f44c9f3`
  Final state: CloudAPI 10 mUSDG, owner vault balance 0.

## Demo flow (60 seconds)

1. Connect on Robinhood Chain Testnet (46630). Deposit **1,000 USDG**. Set
   policy: **max $25/tx · $100 rolling 24h cap · allowlist [CloudAPI,
   RWA-DCA] · 7-day expiry**.
2. **Run Honest Agent ($10 API payment)** → confirms onchain; balance
   `990 USDG`, remaining 24h allowance `90 USDG`, explorer link shown.
3. **Simulate Prompt-Injection Attack ($500 drain)** → reverts onchain
   (`ExceedsPerTxCap`): **"Attack Blocked Onchain — $0 Lost"**.
4. **1-Click Emergency Freeze** → even a valid $5 payment reverts
   (`OwnerPaused`); **Owner Withdraw ($990)** succeeds immediately,
   proving funds can never be trapped.
5. Trust close: verified contract link, test/coverage/static-analysis
   badges, roadmap.

## Roadmap

- **M1 — Mainnet & audit (weeks 1–4):** deploy the audited
  `AgentPolicyVault` on Robinhood Chain Mainnet (4663) with native USDG,
  complete external security review, and publish an open-source TypeScript
  SDK (`@guardrailpay/sdk`) for LangChain / MCP agents.
- **M2 — x402 middleware & gasless UX (weeks 5–8):** an x402-compatible
  HTTP 402 payment adapter using GuardRailPay EIP-712 signatures plus
  gasless sponsorship, so retail users pay zero gas.
- **M3 — Adoption pilot (weeks 9–12):** onboard 5+ pilot API/commerce
  merchants and 100+ active funded vaults (recurring USDG bills and
  automated RWA DCA), plus an optional Stylus anomaly-scoring module if
  volume justifies it.

## Develop

Requirements: [Foundry](https://getfoundry.sh) (`forge`, `cast`, `anvil`).
Solidity 0.8.33, OpenZeppelin Contracts v5.7.0.

```bash
forge build
forge test          # 81 tests: unit + fuzz + invariant suites
forge coverage      # 100% lines/statements/branches/functions on both contracts
```

Test coverage includes: token-bucket refill maths and boundary-burst
regression, per-tx and velocity-cap reverts, cap lowering saturation,
allowlist epochs after revoke, timelocked increases (not-effective-before,
effective-after, cancel, stale-pending cancellation on decrease, agent
exploitation attempts), the vault-as-target guard on every target-adding
path, guardian pause-only semantics, EIP-712 signed payments (replay,
nonce cancel, deadline, wrong-chain and wrong-vault domains, relayer
tampering, ERC-1271 signers including a reverting signer), fee-on-transfer
deposit accounting, blacklist-token graceful-revert behaviour, reentrancy
attempts from a malicious token, multi-owner isolation, and
solvency/bucket invariants under random deposits, withdrawals, payments,
cap changes, pauses, and time warps — for both a standard token and a
fee-on-transfer token. A rolling-window invariant additionally proves the
velocity bound over the recorded payment history (direct and signed
payments, cap changes, revokes interleaved): spend over any
payment-anchored window never exceeds `maxCap + maxCap * window / 86400`.

Static analysis (Slither): no High or Medium findings. Three
`incorrect-equality` notes are deliberate exact-zero/sentinel checks,
annotated in code; `timestamp` notes are day-granularity uses (24h bucket,
session expiry, 24h timelock) where validator drift of seconds is
immaterial. See [SECURITY.md](SECURITY.md) for the threat model, known
design limits, and the full triage.

## Deploy

Robinhood Chain Testnet: chain ID `46630`, RPC
`https://rpc.testnet.chain.robinhood.com`, explorer
https://explorer.testnet.chain.robinhood.com.

1. Fund the deployer with test ETH from the faucet:
   https://faucet.testnet.chain.robinhood.com
   (deployment needs ≈ 0.00005 ETH at current testnet gas prices).
2. Deploy:

```bash
PRIVATE_KEY=0x... forge script script/Deploy.s.sol \
  --rpc-url robinhood_testnet --broadcast
```

3. Run the full proof (demo sequence incl. onchain rogue attempts):

```bash
RPC_URL=https://rpc.testnet.chain.robinhood.com \
PRIVATE_KEY=0x... AGENT_PRIVATE_KEY=0x... ./script/proof.sh
```

Private keys are read from environment variables only and must never be
committed.

## Security model

- No admin keys, no upgradeability, no pause that can trap owner funds.
- Checks-effects-interactions plus `ReentrancyGuard` on every fund-moving
  function; `SafeERC20` for all token movements.
- Balance-delta deposit accounting: the ledger always matches holdings,
  including with fee-on-transfer tokens.
- Limit increases are timelocked (24h) with owner cancellation; decreases,
  pauses, and revocations are instant. A guardian can only pause.
- Revocation bumps the allowlist epoch and signature nonce: stale targets
  and outstanding signed intents die with the revocation.
- EIP-712 domain separation binds signatures to this contract and chain;
  per-agent nonces prevent replay; deadlines bound intent lifetime.
- All arithmetic is checked (Solidity 0.8.33); bucket refill uses the local
  overflow-safe decomposition (`whole * elapsed + floor(rem * elapsed / 86400)`)
  and floors; timestamp casts are range-checked and revert on
  overflow instead of truncating.
- The token address is immutable: production deployment points the vault
  at the real USDG contract; `MockUSDG` exists only for testnet demos.

## Repository layout

```
contracts/   AgentPolicyVault.sol, MockUSDG.sol
test/        Foundry unit, fuzz, and invariant tests
script/      Deploy.s.sol, Proof.s.sol, proof.sh
frontend/    Live demo dashboard — https://ajfaysal.github.io/guardrailpay/
```

## License

MIT
