# GuardRailPay

**Policy-enforced agentic payments on Robinhood Chain.**

GuardRailPay is a non-custodial vault that lets you fund AI agents with USDG
while the chain itself enforces the rules: per-transaction caps, daily caps,
recipient allowlists, session expiry, and an instant kill-switch. The agent
holds a scoped session key; it can only ever spend inside the policy you set
onchain. If the agent goes rogue — or its key leaks — the worst case is
bounded by the policy, and you can freeze it in one transaction.

Built by DevFaysal.

## Why

AI agents that pay for APIs, data, and services need spending power, but
handing an agent a raw private key means handing it the whole balance.
GuardRailPay splits the roles:

- **Owner** — holds the funds, sets the policy, can pause or revoke at any
  moment, and can always withdraw. Funds can never be trapped.
- **Agent** — a session key that can call exactly one fund-moving function,
  `agentPay`, and only inside the owner's policy.
- **Vault** — the contract that checks every rule onchain before any token
  moves. No offchain server decides whether a payment is allowed.

## Architecture

```mermaid
flowchart LR
    subgraph Owner["Owner (human)"]
        O[Owner wallet]
    end
    subgraph Agents["Agents (session keys)"]
        A1[Research agent]
        A2[Trading agent]
    end
    subgraph Vault["AgentPolicyVault"]
        P[Policy engine<br/>caps · allowlist · expiry · pause]
        B[(Per-owner balances)]
    end
    T[USDG token]
    R1[API provider]
    R2[Data service]

    O -- deposit / withdraw --> Vault
    O -- registerAgent · pause · revoke --> P
    A1 -- agentPay --> P
    A2 -- agentPay --> P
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
| `dailyCap`     | Hard cap on cumulative spend per 24h window.                            |
| `windowStart`  | Anchor of the current 24h window (set at the first spend after a lapse). |
| `spentInWindow`| Cumulative spend inside the current window.                             |
| `expiry`       | Session expiry; valid while `block.timestamp <= expiry`.                |
| `active`       | `false` after `revokeAgent`; re-registering reactivates.                |
| allowlist      | Per-agent set of recipient addresses the agent may pay.                 |

`agentPay(owner, target, amount)` evaluates, in order:

1. Owner not paused (`emergencyPause` kill-switch)
2. Agent active for that owner
3. Session not expired
4. Amount non-zero, target non-zero
5. `amount <= maxPerTx`
6. Target on the agent's allowlist
7. Window roll-forward, then `spentInWindow + amount <= dailyCap`
8. Owner balance covers the amount

Any violation reverts with a descriptive custom error (for example
`ExceedsPerTxCap(500000000, 100000000)`) and changes no state. The
`checkPolicy` view runs the identical checks offchain so agents and UIs can
pre-flight a payment and surface the exact reason it would fail.
On success, the window accounting and the owner's balance are debited
*before* the token transfer (checks-effects-interactions), and every
fund-moving entry point is reentrancy-guarded.

Design decisions worth knowing:

- **Violations revert; they are not half-executed.** A reverted transaction
  is still visible in the explorer with its decoded custom error, which is
  the audit trail for blocked spends. `checkPolicy` exists for pre-flight.
- **Anchored 24h window.** The window resets 24h after its anchor (the
  first spend after a lapse), not at calendar midnight. Boundary behaviour
  is pinned by tests.
- **Re-registering preserves window spend.** Updating caps or expiry never
  launders a fresh daily allowance.
- **Pause is per-owner.** There is no global admin and no upgrade path.
  Pausing freezes agents only; `withdraw` always works.
- **Isolation.** Policies and balances are keyed by owner; one owner's
  agent cannot touch another owner's funds, even if the same agent address
  serves several owners under different policies.

## Contracts

| Contract           | Purpose                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `AgentPolicyVault` | Policy engine + per-owner balances. Immutable token address.            |
| `MockUSDG`         | Testnet-only 6-decimal ERC-20 stand-in for USDG with a public faucet.   |

### Robinhood Chain Testnet (chain ID 46630)

Deployment is scripted and simulated; it broadcasts as soon as the deployer
is funded with test ETH (see [Deploy](#deploy)).

- Deployer / owner: `0xCCB4b8Bede9F677ad29efF64151A13316425C1C0`
- Agent session key: `0xc4710a39DD890eeaD928Df66038189E715ff89EA`
- MockUSDG: _pending funding_
- AgentPolicyVault: _pending funding_
- Explorer: https://explorer.testnet.chain.robinhood.com

### Local proof run (Anvil, chain 31337)

The full demo flow was executed end-to-end against a local chain with the
same scripts used for testnet:

- MockUSDG: `0x44cf0D947B7F23E6C4e2a13919f4Ba2888bB2C0B`
- AgentPolicyVault: `0xe3F579aFe00fC3ECB5d1D86f190B22dC260335e4`
- Honest payment (10 mUSDG): `0xcd0124b99ef03430cd04ef7af91a9d6caca88113942c5b3fc9a83594507ca795`
- Rogue 500 mUSDG drain attempt — reverted `ExceedsPerTxCap`: `0xb1e887b85f4e98c0b3996bdeed7eee7e61fabc99f620ebf269a273b856c405eb`
- Off-allowlist attempt — reverted `TargetNotAllowed`: `0x2ddea40a5214011504c89c897482813aed0fb734df05dedd18b2d12a06b043b1`
- Kill-switch pause + full owner withdrawal while paused: succeeded; final
  target balance 10 mUSDG, owner vault balance 0.

## Demo flow

1. Owner claims test ETH, deploys (or connects to) the vault, faucets
   mUSDG, and deposits 1,000 mUSDG.
2. Owner registers an agent: **100 mUSDG per tx, 250 mUSDG per day, one
   allowlisted API provider, 7-day session.**
3. **Honest agent** pays 10 mUSDG for an API call → succeeds, `AgentPaid`
   event emitted, window spend updates.
4. **Rogue agent** tries to drain 500 mUSDG → reverts onchain with
   `ExceedsPerTxCap`. Tries an off-allowlist address → reverts with
   `TargetNotAllowed`. Both attempts are visible as failed transactions.
5. Owner hits **emergency pause** → every further agent payment reverts
   with `OwnerPaused`; owner withdraws the full balance in the same state.

## Develop

Requirements: [Foundry](https://getfoundry.sh) (`forge`, `cast`, `anvil`).

```bash
forge build
forge test          # unit + fuzz + invariant suites
forge coverage      # 100% lines/branches/functions on both contracts
```

Test coverage includes: normal spends, per-tx and daily cap reverts,
24h window reset and its exact boundary, allowlist enforcement, session
expiry boundary, pause/revoke kill-switches (including withdraw-while-paused),
multi-owner isolation, reentrancy attempts from a malicious token, fuzzed
policy enforcement, and solvency invariants (vault holdings always exactly
back owner balances; window spend never exceeds the daily cap).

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

3. Run the full proof (honest payment + onchain rogue attempts):

```bash
RPC_URL=https://rpc.testnet.chain.robinhood.com \
PRIVATE_KEY=0x... AGENT_PRIVATE_KEY=0x... ./script/proof.sh
```

Private keys are read from environment variables only and must never be
committed.

## Security model

- No admin keys, no upgradeability, no pause that can trap owner funds.
- Checks-effects-interactions plus `ReentrancyGuard` on every fund-moving
  function; `SafeERC20` for all token movements, so a callback-bearing or
  non-standard token cannot reenter or silently fail.
- All policy arithmetic is checked (Solidity 0.8.24); window and expiry
  boundaries are pinned by tests.
- `block.timestamp` is used at day granularity (24h windows, session
  expiry), where validator-level drift of seconds is immaterial.
- The token address is immutable: production deployment points the vault
  at the real USDG contract; `MockUSDG` exists only for testnet demos.

## Repository layout

```
contracts/   AgentPolicyVault.sol, MockUSDG.sol
test/        Foundry unit, fuzz, and invariant tests
script/      Deploy.s.sol, Proof.s.sol, proof.sh
frontend/    Demo dashboard (in progress)
```

## License

MIT
