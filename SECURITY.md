# GuardRailPay — Security Notes

`AgentPolicyVault` lets an owner deposit a USDG-style ERC-20 and register
AI-agent session keys with onchain spending policy: a per-transaction cap,
a rolling 24-hour velocity cap (token bucket), a target allowlist, and a
session expiry. Agents can only move funds to allowlisted targets within
those bounds. The owner can pause instantly (directly or via a pause-only
guardian), revoke an agent, and withdraw at any time, including while
paused.

This document records the threat model, the known design limits, and the
static-analysis triage. It is written to be read alongside the source; it
does not claim any third-party certification. The contracts are deployed
on Robinhood Chain Testnet (chain ID 46630) for evaluation; see the
README for addresses and proof transactions.

## Threat model

### What the vault protects against

- **A compromised or misbehaving agent key.** The worst case for a leaked
  agent session key is bounded by policy: at most `maxPerTx` per payment,
  at most `dailyCap` of velocity over any rolling window (spend over an
  interval of length `T` is at most `dailyCap + dailyCap * T / 86400`),
  only to allowlisted targets, and only until the session expiry. The
  owner (or guardian) can freeze all agent payments instantly with
  `emergencyPause` / `guardianPause`.
- **Prompt-injection / rogue-instruction drains.** An agent talked into a
  large or off-allowlist payment simply reverts (`ExceedsPerTxCap`,
  `ExceedsDailyCap`, `TargetNotAllowed`); no funds move.
- **Replayed or altered signed intents.** Signed payments are EIP-712
  intents bound to this contract, the deployment chain, owner, agent,
  target, amount, nonce and deadline. Nonces are single-use, and
  `cancelNonce` / revocation invalidates outstanding intents.
- **Accidental limit raises on a live agent (the timelock).** Any update
  that raises a cap or extends a live session's expiry is timelocked for
  24 hours (`INCREASE_DELAY`). During that window the old, tighter policy
  stays in force and the owner can cancel the pending change. This
  protects against operational and UI errors — fat-fingered limits, a
  buggy dashboard, a mis-scoped API call — and gives owners and
  watchtowers time to notice and cancel an accidental raise before it
  takes effect. Limit *decreases* and freezes are always instant.

### What the vault does not protect against

- **A compromised owner key.** The timelock is *not* a defense against a
  stolen owner key: the owner can always withdraw their full balance, so
  an attacker holding the owner key can simply take the funds directly.
  The timelock only governs the agent-policy surface. Owners should treat
  the owner key as the root of trust (hardware wallet / multisig for
  meaningful balances).
- **A malicious or compromised token.** The vault trusts its immutable
  token contract for transfer semantics. Balance-delta deposit accounting
  keeps the ledger correct for fee-on-transfer tokens, and payments
  revert atomically if the token reverts (see the blacklist-token tests),
  but a token that lies about balances or moves funds arbitrarily is out
  of scope.
- **Allowlist judgement.** If the owner allowlists a malicious target,
  the agent may pay it within caps. Policy bounds the loss; it does not
  judge targets.
- **Guardian misuse beyond pausing.** The guardian role can only pause.
  It cannot unpause, move funds, or change policy. A malicious guardian
  can at worst deny agent service until the owner unpauses.

### Planned hardening (Milestone 1, v2)

A cold-owner / hot-policyManager split is planned for the mainnet
milestone: a cold owner key (multisig) that alone can withdraw, and a hot
policy-manager key that can propose policy changes through the timelock
but cannot withdraw. That split turns the timelock into a real defense
against a compromised hot key. It is deliberately **not** in v1: adding a
second privileged role before the core policy engine has been exercised
would widen the audit surface for the testnet release.

## Policy mechanics worth knowing

- **Token bucket, no boundary to straddle.** The daily cap is a
  continuously refilling bucket (`dailyCap` tokens per 86,400 seconds),
  not a fixed calendar window, so there is no midnight-straddle doubling.
  Lowering `dailyCap` saturates the bucket to the new cap immediately;
  raising it refills gradually at the new rate.
- **New vs. existing agents.** Registration of a new agent applies
  immediately (there is no live session to protect yet). Updates to a
  live agent that raise caps or extend expiry go through the timelock;
  anything else applies instantly.
- **Allowlist epochs.** Revoking an agent bumps its allowlist epoch, so
  targets approved under the old registration — including pending
  activations — do not silently carry over to a re-registration.
- **Signature check ordering.** In `agentPayWithSignature`, deadline,
  nonce and signature validity are checked before policy checks, so an
  invalid signature cannot probe policy state. The nonce increment is
  written before the payment executes, but an EVM revert rolls back
  `policy.nonce` atomically along with every other state change: a
  payment that reverts on policy grounds does **not** burn the nonce,
  and the same signed intent can be retried after a policy change.
- **Guardian may equal agent or owner.** Registering the agent itself (or
  the owner) as guardian is permitted; the role is pause-only, so the
  worst case is the agent freezing itself.

## Known design limits

- **F5 — Refill-floor rounding.** Bucket refill is computed with integer
  division at each settlement (`floor(cap * elapsed / 86400)` via an
  overflow-safe decomposition). Sub-unit accrual is lost rather than
  rounded up, so rounding always favours the vault: an agent may receive
  marginally *less* allowance than the exact real-valued rate, never
  more. With 6-decimal tokens the loss is below one base unit per
  settlement.
- **F6 — Pending-target removal.** Calling `setTargetAllowed(target,
  false)` deletes any pending timelocked activation for that target, in
  addition to deactivating it. A target whose activation was scheduled
  and then removed must be re-added through the full timelock; there is
  no way to revive the original schedule.
- **F7 — Unaccounted donations.** Tokens sent directly to the vault
  address (outside `deposit`) increase the vault's token holdings but are
  not credited to any owner. Holdings therefore always cover the ledger
  (`holdings >= sum(balances)` is an invariant), and donated tokens are
  not withdrawable by anyone. This is intentional: crediting unsolicited
  transfers would let third parties manipulate accounting.
- **F7 — ERC-1271 gas.** For contract signers, signature validation makes
  a `staticcall` to the signer's `isValidSignature`. A signer can burn
  gas in that call, but the cost falls on whoever submits the payment
  (typically the agent's own relayer), and validation is scoped to the
  signer's own agent policy — one agent's expensive signer cannot grief
  another agent's payments beyond ordinary block gas limits. A signer
  whose validation reverts is treated as an invalid signature.
- **ERC-1271 malformed return data.** If a contract signer (including an
  EIP-7702 delegated agent) returns empty data, fewer than 32 bytes, or a
  value that is not a well-formed `bytes4`, ABI decoding of the result
  reverts outside the `try/catch` with an empty revert rather than the
  vault's `InvalidSignature` error. The failure is scoped to that agent's
  own signed-payment path: no funds move, no state changes persist, and
  other agents and the direct `agentPay` path are unaffected. UIs and
  relayers should therefore treat a raw/empty revert on the signed path
  as a signature-validation failure, not assume every signature failure
  decodes to `InvalidSignature`.
- **Blacklist-style tokens.** If the underlying token blacklists the
  vault, an owner, or a target, the affected transfers revert atomically:
  no ledger debit, bucket spend, or nonce consumption is left behind, and
  pause/unpause and other unaffected operations keep working. Owners
  blacklisted by the token cannot deposit or withdraw until unblacklisted
  — that is the token's policy, not the vault's. Covered by
  `test_BlacklistedTargetPaymentRevertsCleanly` and
  `test_BlacklistedOwnerDepositWithdrawRevertCleanly`.

## Final audit patch notes (F1 / F2 / F4)

These fixes were applied after an external review round returned a
conditional approval pending them. No ABI-breaking changes were made;
`TargetIsVault` is an additive error.

- **F1 — Stale pending increase cancelled on decrease.** Previously, an
  owner who scheduled a timelocked cap increase and then lowered (or
  re-set) caps without scheduling a new increase left the old pending
  increase alive; it could later execute and resurrect the higher caps.
  Now any non-increase update to a live agent deletes a pending increase
  and emits `IncreaseCancelled`. Scheduling a *new* increase still
  overwrites the pending one and resets its 24-hour timer. Regression
  tests: `test_StalePendingCancelledOnDecrease`,
  `test_PendingIncreaseOverwriteResetsTimer`.
- **F2 — `evm_version = "cancun"`.** The build targets Cancun explicitly.
  Opcode compatibility on chain 46630 was verified at first broadcast:
  deployment and the full proof sequence (including the storage-based
  reentrancy guard (`ReentrancyGuard`) on every payment path) executed
  successfully, so the
  `shanghai` fallback was not needed. To make the Cancun target buildable
  with OpenZeppelin v5.7, three library pieces that transitively pulled
  in the Osaka-only `clz` opcode were replaced with local equivalents:
  the bucket refill uses an exact overflow-safe
  decomposition instead of `Math.mulDiv`; signature checking uses ECDSA
  recovery for EOAs plus an ERC-1271 `staticcall` (equivalent to
  `SignatureChecker` for well-formed signers — see the malformed-return
  design limit below); and the EIP-712 domain separator is
  implemented locally with the same cached-separator + fork-rebuild
  behaviour and the same `eip712Domain()` output (fields `0x0f`, name
  `GuardRailPay`, version `1`). Regression tests:
  `test_HugeCapRefillNoOverflow`, `test_EIP712DomainAndForkRebuild`,
  `test_Reverting1271SignerRejectedCleanly`.
- **F4 — The vault cannot be its own target.** `TargetIsVault` now
  reverts if `target == address(this)` on every path that adds a target:
  `registerAgent`, `setTargetAllowed` (both directions), and
  `activateTarget` as defense in depth. Pending activations can only be
  created through the same gated paths, and execution re-checks, so a
  pending target can never resolve to the vault. Tests:
  `test_RegisterVaultAsTargetReverts`, `test_SetTargetAllowedVaultReverts`,
  `test_ActivateVaultTargetReverts`.

## Verification summary

- **Tests:** 81 Foundry tests pass (unit, fuzz, and invariant suites),
  including a rolling-window invariant that records every successful
  payment (direct and signed, with cap changes and revokes interleaved)
  and asserts the velocity bound over all payment-anchored windows.
- **Coverage:** 100% lines, statements, branches, and functions on both
  `AgentPolicyVault` and `MockUSDG`.
- **Static analysis (Slither 0.11.6):** no High or Medium findings after
  triage. Remaining notes, all assessed as false positives or immaterial:
  - `incorrect-equality` (3, Medium severity class): deliberate exact
    comparisons — the chain-id equality that decides whether the cached
    EIP-712 separator is stale, and exact-zero sentinel checks for
    unregistered policies / unset pending state. None compares a
    manipulable value for security effect.
  - `timestamp` (12, Low): day-granularity uses only (24-hour bucket
    window, session expiry, 24-hour timelock). Validator drift of seconds
    cannot materially change any outcome.
  - `pragma` (Informational): version-constraint notes on vendored
    OpenZeppelin interfaces; the project compiles with Solidity 0.8.33.
- **Onchain proof (chain 46630):** the README lists the deployment and
  the full proof sequence — honest payment, three blocked rogue attempts
  (`ExceedsPerTxCap`, `TargetNotAllowed`, `OwnerPaused`), freeze, and
  owner withdrawal while paused — each verified against its transaction
  receipt and revert data.
