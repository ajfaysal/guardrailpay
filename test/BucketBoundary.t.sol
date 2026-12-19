// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Test} from "forge-std/Test.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice Regression test for the anchored-window boundary flaw. The
///         original fixed 24h window let an agent spend the full daily cap
///         just before the window reset and the full cap again just after,
///         moving 2x the daily cap within seconds (proven against the old
///         code in commit be918e3). The token bucket refills continuously,
///         so the identical sequence is now bounded by the cap plus a few
///         seconds of refill.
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

    /// @notice The old exploit sequence, now bounded: spend 1 unit, spend
    ///         the rest of the cap 10 seconds before the old window would
    ///         have reset, then try to spend the full cap again 1 second
    ///         after. The bucket has only refilled 11 seconds' worth
    ///         (31,828 base units), so the second full-cap spend reverts.
    function test_BoundaryBurstBounded() public {
        vm.prank(agent);
        vault.agentPay(owner, target, 1);

        vm.warp(START_TS + 1 days - 10);
        vm.prank(agent);
        vault.agentPay(owner, target, DAILY_CAP - 1);

        vm.warp(START_TS + 1 days + 1);
        // 11 seconds of refill at 250e6/86400 per second, plus the 1 token
        // left over: 31,829 available, not a fresh 250e6.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, DAILY_CAP, 31_829));
        vault.agentPay(owner, target, DAILY_CAP);

        // Spending exactly the refilled amount works.
        vm.prank(agent);
        vault.agentPay(owner, target, 31_829);

        // Total across the boundary: cap + 11 seconds of refill, not 2x cap.
        assertEq(token.balanceOf(target), 250_031_829);
        assertEq(vault.balances(owner), 1_000e6 - 250_031_829);
    }

    /// @notice Rolling velocity bound: after draining the bucket, one hour
    ///         of refill grants exactly one hour's worth of the daily cap.
    function test_RollingVelocityBound() public {
        vm.prank(agent);
        vault.agentPay(owner, target, DAILY_CAP);

        vm.warp(START_TS + 1 hours);
        // 250e6 * 3600 / 86400 = 10,416,666 (floored)
        assertEq(vault.remainingDailyAllowance(owner, agent), 10_416_666);

        vm.prank(agent);
        vault.agentPay(owner, target, 10_416_666);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);
    }

    /// @notice Refill maths: available tokens equal the floored linear
    ///         refill, capped at capacity, for arbitrary caps and elapsed
    ///         times.
    function testFuzz_BucketRefill(uint256 cap, uint256 elapsed) public {
        cap = bound(cap, 1, 1e12);
        elapsed = bound(elapsed, 0, 3 days);

        address fAgent = makeAddr("refillAgent");
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(fAgent, cap, cap, targets, uint64(block.timestamp) + 30 days);

        // Drain the bucket fully (owner balance is 1,000e6; cap may exceed
        // it, so top up first).
        vm.startPrank(owner);
        for (uint256 i = 0; i < 200; ++i) token.faucet();
        token.approve(address(vault), 2e12);
        vault.deposit(2e12);
        vm.stopPrank();

        vm.prank(fAgent);
        vault.agentPay(owner, target, cap);
        assertEq(vault.remainingDailyAllowance(owner, fAgent), 0);

        vm.warp(block.timestamp + elapsed);
        uint256 expected = elapsed >= 1 days ? cap : (cap * elapsed) / 86_400;
        if (expected > cap) expected = cap;
        assertEq(vault.remainingDailyAllowance(owner, fAgent), expected);
        assertLe(vault.remainingDailyAllowance(owner, fAgent), cap);
    }
}
