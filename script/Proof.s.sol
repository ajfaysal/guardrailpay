// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Script, console} from "forge-std/Script.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice Demo proof, honest flow: deploy, deposit 1,000 mUSDG, register an
///         agent (25/tx, 100/day bucket, two allowlisted services, 7-day
///         session), run an honest 10 mUSDG payment, then freeze via the
///         kill-switch and withdraw the remaining 990 mUSDG.
/// @dev The rogue (reverting) attempts are sent separately with `cast send`
///      so they land onchain as failed transactions with visible hashes;
///      see script/proof.sh. Works against any RPC. Against Robinhood Chain
///      Testnet:
///        forge script script/Proof.s.sol --rpc-url robinhood_testnet --broadcast
///      Keys come from PRIVATE_KEY (owner/deployer) and AGENT_PRIVATE_KEY.
contract Proof is Script {
    address internal constant CLOUD_API = 0x1111111111111111111111111111111111111111;
    address internal constant RWA_DCA = 0x3333333333333333333333333333333333333333;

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

        // --- Register agent: 25/tx, 100/day bucket, two services, 7 days ---
        address[] memory targets = new address[](2);
        targets[0] = CLOUD_API;
        targets[1] = RWA_DCA;
        vault.registerAgent(agent, 25e6, 100e6, targets, uint64(block.timestamp) + 7 days);

        // --- Give the agent gas money ---
        (bool funded,) = agent.call{value: 0.001 ether}("");
        require(funded, "agent funding failed");
        vm.stopBroadcast();

        console.log("MockUSDG:        ", address(token));
        console.log("AgentPolicyVault:", address(vault));
        console.log("Owner:           ", owner);
        console.log("Agent:           ", agent);

        // --- Honest agent pays 10 mUSDG (must succeed) ---
        vm.startBroadcast(agentKey);
        vault.agentPay(owner, CLOUD_API, 10e6);
        vm.stopBroadcast();
        console.log("Honest payment of 10 mUSDG succeeded. CloudAPI balance:", token.balanceOf(CLOUD_API));
        console.log("Owner vault balance (expect 990):", vault.balances(owner));
        console.log("Remaining 24h allowance (expect 90):", vault.remainingDailyAllowance(owner, agent));
        console.log("Rogue attempts, freeze, and withdrawal follow in script/proof.sh.");
    }
}
