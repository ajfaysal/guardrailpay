// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice Regression test for the anchored-window boundary flaw: with a
///         fixed 24h window, an agent can spend the full daily cap just
///         before the window resets and the full cap again just after,
///         moving 2x the daily cap within seconds.
contract BucketBoundaryTest is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;

    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address internal target = makeAddr("target");

    uint256 internal constant MAX_PER_TX = 250e6;
    uint256 internal constant DAILY_CAP = 250e6;
    uint64 internal constant START_TS = 1_700_000_000;

    function setUp() public {
        vm.warp(START_TS);
        token = new MockUSDG();
        vault = new AgentPolicyVault(token);

        vm.startPrank(owner);
        token.faucet();
        token.approve(address(vault), 1_000e6);
        vault.deposit(1_000e6);
        address[] memory targets = new address[](1);
        targets[0] = target;
        vault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, targets, START_TS + 7 days);
        vm.stopPrank();
    }

    /// @notice EXPLOIT (anchored window): anchor the window with a 1-unit
    ///         spend, spend the rest of the cap 10 seconds before the
    ///         window resets, then spend the full cap again 1 second after
    ///         the reset. Total moved inside ~11 seconds: 2x the daily cap.
    function test_BoundaryDoubleSpend() public {
        // Anchor the window at START_TS.
        vm.prank(agent);
        vault.agentPay(owner, target, 1);

        // 10 seconds before the window resets: spend the remaining cap.
        vm.warp(START_TS + 1 days - 10);
        vm.prank(agent);
        vault.agentPay(owner, target, DAILY_CAP - 1);

        // 1 second after the reset: a fresh window grants the full cap again.
        vm.warp(START_TS + 1 days + 1);
        vm.prank(agent);
        vault.agentPay(owner, target, DAILY_CAP);

        // 500e6 moved, with 499,999,999 of it inside an 11-second span,
        // under a 250e6 "daily" cap.
        assertEq(token.balanceOf(target), 2 * DAILY_CAP);
        assertEq(vault.balances(owner), 1_000e6 - 2 * DAILY_CAP);
    }
}
