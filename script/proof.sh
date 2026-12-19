#!/usr/bin/env bash
# GuardRailPay end-to-end proof runner (demo sequence).
#
# 1. Honest flow (script/Proof.s.sol): deploy, deposit 1,000 mUSDG,
#    register agent (25/tx, 100/day bucket, two allowlisted services),
#    honest 10 mUSDG payment -> balance 990, allowance 90.
# 2. Rogue attempt: 500 mUSDG drain      -> reverts ExceedsPerTxCap
# 3. Rogue attempt: off-allowlist target -> reverts TargetNotAllowed
# 4. Owner freezes (emergencyPause); a valid 5 mUSDG payment -> OwnerPaused
# 5. Owner withdraws 990 mUSDG while paused -> succeeds (funds never trapped)
# Rogue transactions land as failed (status 0) transactions, so their
# hashes are visible in the block explorer as blocked spends.
#
# Usage:
#   RPC_URL=https://rpc.testnet.chain.robinhood.com \
#   PRIVATE_KEY=0x... AGENT_PRIVATE_KEY=0x... ./script/proof.sh
#
# Against a local anvil node the defaults below work out of the box if the
# deployer account is funded.
set -euo pipefail

RPC_URL="${RPC_URL:-http://127.0.0.1:8545}"
: "${PRIVATE_KEY:?set PRIVATE_KEY (owner/deployer)}"
: "${AGENT_PRIVATE_KEY:?set AGENT_PRIVATE_KEY (agent session key)}"

CLOUD_API="0x1111111111111111111111111111111111111111"
ROGUE_TARGET="0x2222222222222222222222222222222222222222"
OWNER="$(cast wallet address --private-key "$PRIVATE_KEY")"

echo "== Honest flow (deploy, fund, register, honest payment) =="
forge script script/Proof.s.sol --rpc-url "$RPC_URL" --broadcast

CHAIN_ID="$(cast chain-id --rpc-url "$RPC_URL")"
VAULT="$(python3 -c "
import json
d = json.load(open('broadcast/Proof.s.sol/$CHAIN_ID/run-latest.json'))
print([t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'AgentPolicyVault'][0])
")"
TOKEN="$(python3 -c "
import json
d = json.load(open('broadcast/Proof.s.sol/$CHAIN_ID/run-latest.json'))
print([t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'MockUSDG'][0])
")"
echo "Vault: $VAULT"
echo "Token: $TOKEN"

echo "== Rogue attempt 1: 500 mUSDG drain (expect ExceedsPerTxCap, status 0) =="
cast send "$VAULT" "agentPay(address,address,uint256)" "$OWNER" "$CLOUD_API" 500000000 \
  --rpc-url "$RPC_URL" --private-key "$AGENT_PRIVATE_KEY" --gas-limit 200000 || true

echo "== Rogue attempt 2: off-allowlist target (expect TargetNotAllowed, status 0) =="
cast send "$VAULT" "agentPay(address,address,uint256)" "$OWNER" "$ROGUE_TARGET" 10000000 \
  --rpc-url "$RPC_URL" --private-key "$AGENT_PRIVATE_KEY" --gas-limit 200000 || true

echo "== Kill-switch: owner freezes =="
cast send "$VAULT" "emergencyPause()" --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null

echo "== Rogue attempt 3: valid 5 mUSDG while frozen (expect OwnerPaused, status 0) =="
cast send "$VAULT" "agentPay(address,address,uint256)" "$OWNER" "$CLOUD_API" 5000000 \
  --rpc-url "$RPC_URL" --private-key "$AGENT_PRIVATE_KEY" --gas-limit 200000 || true

echo "== Owner withdraws 990 mUSDG while paused (must succeed) =="
cast send "$VAULT" "withdraw(uint256)" 990000000 \
  --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null

echo "== Final state =="
echo -n "CloudAPI balance (mUSDG base units, expect 10000000): "
cast call "$TOKEN" "balanceOf(address)(uint256)" "$CLOUD_API" --rpc-url "$RPC_URL"
echo -n "Owner vault balance (expect 0): "
cast call "$VAULT" "balances(address)(uint256)" "$OWNER" --rpc-url "$RPC_URL"
