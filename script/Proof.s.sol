// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Script, console} from "forge-std/Script.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice Demo setup + honest-flow proof: deploy, fund, register an agent,
///         run an honest payment, pause via kill-switch, withdraw.
/// @dev The rogue (reverting) attempts are sent separately with `cast send`
///      so they land onchain as failed transactions with visible hashes;
///      see script/proof.sh. Works against any RPC. Against Robinhood Chain
///      Testnet:
///        forge script script/Proof.s.sol --rpc-url robinhood_testnet --broadcast
///      Keys come from PRIVATE_KEY (owner/deployer) and AGENT_PRIVATE_KEY.
contract Proof is Script {
    address internal constant TARGET = 0x1111111111111111111111111111111111111111;

    function run() external {
        uint256 ownerKey = vm.envUint("PRIVATE_KEY");
        uint256 agentKey = vm.envUint("AGENT_PRIVATE_KEY");
        address owner = vm.addr(ownerKey);
        address agent = vm.addr(agentKey);

        // --- Deploy ---
        vm.startBroadcast(ownerKey);
        MockUSDG token = new MockUSDG();
        AgentPolicyVault vault = new AgentPolicyVault(token);

        // --- Owner funds the vault with 1,000 mUSDG ---
        token.faucet();
        token.approve(address(vault), 1_000e6);
        vault.deposit(1_000e6);

        // --- Register agent: 100/tx, 250/day, TARGET only, 7-day session ---
        address[] memory targets = new address[](1);
        targets[0] = TARGET;
        vault.registerAgent(agent, 100e6, 250e6, targets, uint64(block.timestamp) + 7 days);

        // --- Give the agent gas money ---
        (bool funded,) = agent.call{value: 0.01 ether}("");
        require(funded, "agent funding failed");
        vm.stopBroadcast();

        console.log("MockUSDG:        ", address(token));
        console.log("AgentPolicyVault:", address(vault));
        console.log("Owner:           ", owner);
        console.log("Agent:           ", agent);

        // --- Honest agent pays 10 mUSDG (must succeed) ---
        vm.startBroadcast(agentKey);
        vault.agentPay(owner, TARGET, 10e6);
        vm.stopBroadcast();
        console.log("Honest payment of 10 mUSDG succeeded. Target balance:", token.balanceOf(TARGET));

        // --- Kill-switch: owner pauses, then withdraws everything ---
        vm.startBroadcast(ownerKey);
        vault.emergencyPause();
        vault.withdraw(990e6);
        vm.stopBroadcast();
        console.log("Owner withdrew while paused. Vault balance:", vault.balances(owner));
        console.log("Target final balance:", token.balanceOf(TARGET));
    }
}
