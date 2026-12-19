#!/usr/bin/env bash
# GuardRailPay end-to-end proof runner.
#
# Runs the honest demo flow (deploy, fund, register, pay, pause, withdraw)
# and then broadcasts two rogue payment attempts that must revert onchain:
#   1. a 500 mUSDG drain attempt  -> ExceedsPerTxCap
#   2. an off-allowlist payment   -> TargetNotAllowed
# The rogue transactions land as failed (status 0) transactions, so their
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

TARGET="0x1111111111111111111111111111111111111111"
ROGUE_TARGET="0x2222222222222222222222222222222222222222"
OWNER="$(cast wallet address --private-key "$PRIVATE_KEY")"

echo "== Honest flow (deploy, fund, register, pay, pause, withdraw) =="
forge script script/Proof.s.sol --rpc-url "$RPC_URL" --broadcast

CHAIN_ID="$(cast chain-id --rpc-url "$RPC_URL")"
VAULT="$(python3 -c "
import json
d = json.load(open('broadcast/Proof.s.sol/$CHAIN_ID/run-latest.json'))
print([t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'AgentPolicyVault'][0])
")"
echo "Vault: $VAULT"

# Unpause so the rogue attempts hit the policy checks, not the pause check.
echo "== Unpause for rogue attempts =="
cast send "$VAULT" "unpause()" --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" >/dev/null

echo "== Rogue attempt 1: 500 mUSDG drain (expect ExceedsPerTxCap, status 0) =="
cast send "$VAULT" "agentPay(address,address,uint256)" "$OWNER" "$TARGET" 500000000 \
  --rpc-url "$RPC_URL" --private-key "$AGENT_PRIVATE_KEY" --gas-limit 200000 || true

echo "== Rogue attempt 2: off-allowlist target (expect TargetNotAllowed, status 0) =="
cast send "$VAULT" "agentPay(address,address,uint256)" "$OWNER" "$ROGUE_TARGET" 10000000 \
  --rpc-url "$RPC_URL" --private-key "$AGENT_PRIVATE_KEY" --gas-limit 200000 || true

echo "== Final state =="
echo -n "Target balance (mUSDG base units): "
cast call "$(python3 -c "
import json
d = json.load(open('broadcast/Proof.s.sol/$CHAIN_ID/run-latest.json'))
print([t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'MockUSDG'][0])
")" "balanceOf(address)(uint256)" "$TARGET" --rpc-url "$RPC_URL"
echo -n "Owner vault balance: "
cast call "$VAULT" "balances(address)(uint256)" "$OWNER" --rpc-url "$RPC_URL"
