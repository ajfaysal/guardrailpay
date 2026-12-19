// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Script, console} from "forge-std/Script.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice Deploys MockUSDG + AgentPolicyVault.
/// @dev Target: Robinhood Chain Testnet (chain ID 46630).
///      Run with:
///        forge script script/Deploy.s.sol --rpc-url robinhood_testnet --broadcast
///      The deployer key is read from the PRIVATE_KEY environment variable and
///      must never be committed to the repository.
contract Deploy is Script {
    function run() external returns (MockUSDG token, AgentPolicyVault vault) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");

        vm.startBroadcast(deployerKey);
        token = new MockUSDG();
        vault = new AgentPolicyVault(token);
        vm.stopBroadcast();

        console.log("Chain ID:        ", block.chainid);
        console.log("MockUSDG:        ", address(token));
        console.log("AgentPolicyVault:", address(vault));
    }
}
