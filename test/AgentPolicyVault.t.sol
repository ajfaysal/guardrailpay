// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";

/// @notice ERC-20 that tries to reenter the vault mid-transfer, to prove the
///         reentrancy guard + CEI ordering hold.
contract ReentrantToken is ERC20 {
    AgentPolicyVault public vault;
    address public attackOwner;
    address public attackTarget;
    bool public armed;
    bool public reenterDepositOk;
    bool public reenterWithdrawOk;
    bool public reenterPayOk;

    constructor() ERC20("Reentrant", "RENT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(AgentPolicyVault vault_, address owner_, address target_) external {
        vault = vault_;
        attackOwner = owner_;
        attackTarget = target_;
        armed = true;
    }

    function _attack() internal {
        if (!armed) return;
        armed = false; // attack once, avoid unbounded recursion
        (bool ok1,) = address(vault).call(abi.encodeCall(AgentPolicyVault.deposit, (1)));
        reenterDepositOk = ok1;
        (bool ok2,) = address(vault).call(abi.encodeCall(AgentPolicyVault.withdraw, (1)));
        reenterWithdrawOk = ok2;
        (bool ok3,) = address(vault).call(abi.encodeCall(AgentPolicyVault.agentPay, (attackOwner, attackTarget, 1)));
        reenterPayOk = ok3;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        _attack();
        return super.transfer(to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        _attack();
        return super.transferFrom(from, to, amount);
    }
}

contract AgentPolicyVaultTest is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;

    address internal owner = makeAddr("owner");
    address internal owner2 = makeAddr("owner2");
    address internal agent = makeAddr("agent");
    address internal agent2 = makeAddr("agent2");
    address internal target = makeAddr("target");
    address internal target2 = makeAddr("target2");
    address internal rogueTarget = makeAddr("rogueTarget");

    uint256 internal constant MAX_PER_TX = 100e6; // 100 USDG
    uint256 internal constant DAILY_CAP = 250e6; // 250 USDG
    uint64 internal constant START_TS = 1_700_000_000;

    function setUp() public {
        vm.warp(START_TS);
        token = new MockUSDG();
        vault = new AgentPolicyVault(token);
        _fund(owner, 1_000e6);
        _registerDefault(owner, agent);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _fund(address who, uint256 amount) internal {
        vm.startPrank(who);
        token.faucet(); // 10,000 mUSDG
        token.approve(address(vault), amount);
        vault.deposit(amount);
        vm.stopPrank();
    }

    function _registerDefault(address owner_, address agent_) internal {
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner_);
        vault.registerAgent(agent_, MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);
    }

    function _pay(address agent_, address owner_, address target_, uint256 amount) internal {
        vm.prank(agent_);
        vault.agentPay(owner_, target_, amount);
    }

    // ------------------------------------------------------------------
    // Funding
    // ------------------------------------------------------------------

    function test_DepositAndWithdraw() public {
        assertEq(vault.balances(owner), 1_000e6);
        assertEq(token.balanceOf(address(vault)), 1_000e6);

        vm.prank(owner);
        vault.withdraw(400e6);
        assertEq(vault.balances(owner), 600e6);
        assertEq(token.balanceOf(owner), 10_000e6 - 1_000e6 + 400e6);
    }

    function test_DepositZeroReverts() public {
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.ZeroAmount.selector);
        vault.deposit(0);
    }

    function test_WithdrawZeroReverts() public {
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.ZeroAmount.selector);
        vault.withdraw(0);
    }

    function test_WithdrawOverBalanceReverts() public {
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.InsufficientBalance.selector, 1_000e6, 1_000e6 + 1)
        );
        vault.withdraw(1_000e6 + 1);
    }

    function test_ConstructorZeroTokenReverts() public {
        vm.expectRevert(AgentPolicyVault.ZeroAddress.selector);
        new AgentPolicyVault(IERC20(address(0)));
    }

    function test_MockUSDGDecimalsAndFaucet() public {
        assertEq(token.decimals(), 6);
        address fresh = makeAddr("fresh");
        vm.expectEmit(true, false, false, true, address(token));
        emit MockUSDG.FaucetMint(fresh, token.FAUCET_AMOUNT());
        vm.prank(fresh);
        token.faucet();
        assertEq(token.balanceOf(fresh), 10_000e6);
    }

    // ------------------------------------------------------------------
    // Happy path
    // ------------------------------------------------------------------

    function test_NormalAgentSpend() public {
        vm.expectEmit(true, true, true, true, address(vault));
        emit AgentPolicyVault.AgentPaid(owner, agent, target, 10e6, DAILY_CAP - 10e6);
        _pay(agent, owner, target, 10e6);

        assertEq(token.balanceOf(target), 10e6);
        assertEq(vault.balances(owner), 1_000e6 - 10e6);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.bucketTokens, DAILY_CAP - 10e6);
        assertEq(p.lastRefill, START_TS);
        assertEq(vault.remainingDailyAllowance(owner, agent), DAILY_CAP - 10e6);
    }

    function test_SpendExactlyAtCaps() public {
        _pay(agent, owner, target, MAX_PER_TX); // == per-tx cap: allowed
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, DAILY_CAP - 2 * MAX_PER_TX); // reaches daily cap exactly
        assertEq(vault.remainingDailyAllowance(owner, agent), 0);
    }

    // ------------------------------------------------------------------
    // Policy violations
    // ------------------------------------------------------------------

    function test_OverPerTxReverts() public {
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, MAX_PER_TX + 1, MAX_PER_TX)
        );
        vault.agentPay(owner, target, MAX_PER_TX + 1);
    }

    function test_OverDailyCapReverts() public {
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX);
        // 50e6 remaining; 50e6 + 1 must revert with remaining = 50e6
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 50e6 + 1, 50e6));
        vault.agentPay(owner, target, 50e6 + 1);
        // Exactly the remainder still works.
        _pay(agent, owner, target, 50e6);
        // Now the window is exhausted.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);
    }

    function test_DailyCapBelowPerTxCap() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent2, 100e6, 50e6, targets, uint64(block.timestamp) + 1 days);

        _pay(agent2, owner, target, 50e6); // daily cap binds first
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);
    }

    function test_UnauthorizedTargetReverts() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TargetNotAllowed.selector, rogueTarget));
        vault.agentPay(owner, rogueTarget, 10e6);
    }

    function test_ZeroTargetReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentPolicyVault.ZeroAddress.selector);
        vault.agentPay(owner, address(0), 10e6);
    }

    function test_ZeroAmountReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentPolicyVault.ZeroAmount.selector);
        vault.agentPay(owner, target, 0);
    }

    function test_InsufficientBalanceReverts() public {
        // Drain most of the balance as owner, leaving less than a valid payment.
        vm.prank(owner);
        vault.withdraw(950e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.InsufficientBalance.selector, 50e6, 60e6));
        vault.agentPay(owner, target, 60e6);
    }

    function test_UnregisteredAgentReverts() public {
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner, agent2));
        vault.agentPay(owner, target, 10e6);
    }

    // ------------------------------------------------------------------
    // Token-bucket behaviour
    // ------------------------------------------------------------------

    function test_BucketRefillsAfter24h() public {
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, 50e6); // bucket drained

        vm.warp(START_TS + 1 days);
        assertEq(vault.remainingDailyAllowance(owner, agent), DAILY_CAP);
        _pay(agent, owner, target, MAX_PER_TX);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.bucketTokens, DAILY_CAP - MAX_PER_TX);
        assertEq(p.lastRefill, START_TS + 1 days);
    }

    function test_BucketContinuousRefill() public {
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, 50e6); // bucket drained at START_TS

        // Half a day later exactly half the cap has refilled.
        vm.warp(START_TS + 12 hours);
        assertEq(vault.remainingDailyAllowance(owner, agent), 125e6);
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, 25e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);

        // One second later: 250e6 * 1 / 86400 = 2,893 base units (floored).
        vm.warp(START_TS + 12 hours + 1);
        assertEq(vault.remainingDailyAllowance(owner, agent), 2_893);
        _pay(agent, owner, target, 2_893);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);
    }

    function test_RemainingAllowanceAfterLapse() public {
        _pay(agent, owner, target, MAX_PER_TX);
        assertEq(vault.remainingDailyAllowance(owner, agent), DAILY_CAP - MAX_PER_TX);
        vm.warp(START_TS + 2 days);
        assertEq(vault.remainingDailyAllowance(owner, agent), DAILY_CAP);
    }

    // ------------------------------------------------------------------
    // Expiry
    // ------------------------------------------------------------------

    function test_ExpiredSessionReverts() public {
        uint64 expiry = START_TS + 7 days;
        vm.warp(expiry); // last valid second: still works
        _pay(agent, owner, target, 10e6);

        vm.warp(expiry + 1);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.SessionExpired.selector, expiry, expiry + 1)
        );
        vault.agentPay(owner, target, 10e6);
    }

    // ------------------------------------------------------------------
    // Kill-switches
    // ------------------------------------------------------------------

    function test_PauseBlocksAgentPayButNotWithdraw() public {
        vm.prank(owner);
        vault.emergencyPause();

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.OwnerPaused.selector, owner));
        vault.agentPay(owner, target, 10e6);

        // Owner funds are never trapped.
        vm.prank(owner);
        vault.withdraw(1_000e6);
        assertEq(vault.balances(owner), 0);

        // Deposits also still work while paused.
        vm.startPrank(owner);
        token.approve(address(vault), 100e6);
        vault.deposit(100e6);
        vm.stopPrank();

        vm.prank(owner);
        vault.unpause();
        _pay(agent, owner, target, 10e6);
    }

    function test_RevokeBlocksAgent() public {
        vm.prank(owner);
        vault.revokeAgent(agent);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner, agent));
        vault.agentPay(owner, target, 10e6);

        // Re-registering reactivates.
        _registerDefault(owner, agent);
        _pay(agent, owner, target, 10e6);
    }

    function test_PauseIsPerOwner() public {
        _fund(owner2, 500e6);
        _registerDefault(owner2, agent2);

        vm.prank(owner);
        vault.emergencyPause();

        // owner2's agent is unaffected by owner1's pause.
        _pay(agent2, owner2, target, 10e6);
        assertEq(vault.balances(owner2), 500e6 - 10e6);
    }

    // ------------------------------------------------------------------
    // Multi-owner isolation
    // ------------------------------------------------------------------

    function test_MultiOwnerIsolation() public {
        _fund(owner2, 500e6);
        _registerDefault(owner2, agent2);

        // agent (owner1's agent) cannot spend owner2's funds.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner2, agent));
        vault.agentPay(owner2, target, 10e6);

        // agent2 (owner2's agent) cannot spend owner1's funds.
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner, agent2));
        vault.agentPay(owner, target, 10e6);

        // Legitimate spends stay in their own lanes.
        _pay(agent, owner, target, 10e6);
        _pay(agent2, owner2, target, 20e6);
        assertEq(vault.balances(owner), 1_000e6 - 10e6);
        assertEq(vault.balances(owner2), 500e6 - 20e6);
        assertEq(token.balanceOf(address(vault)), vault.balances(owner) + vault.balances(owner2));
    }

    function test_SameAgentTwoOwnersIndependentPolicies() public {
        _fund(owner2, 500e6);
        address[] memory targets = new address[](1);
        targets[0] = target2;
        vm.prank(owner2);
        vault.registerAgent(agent, 5e6, 5e6, targets, uint64(block.timestamp) + 1 days);

        // Under owner1: cap 100e6, target allowed.
        _pay(agent, owner, target, 50e6);
        // Under owner2: cap 5e6, only target2 allowed.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, 50e6, 5e6));
        vault.agentPay(owner2, target2, 50e6);
        _pay(agent, owner2, target2, 5e6);
        assertEq(vault.balances(owner2), 500e6 - 5e6);
    }

    // ------------------------------------------------------------------
    // Registration & policy management
    // ------------------------------------------------------------------

    function test_RegisterValidation() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        uint64 future = uint64(block.timestamp) + 1 days;

        vm.startPrank(owner);
        vm.expectRevert(AgentPolicyVault.ZeroAddress.selector);
        vault.registerAgent(address(0), 1, 1, targets, future);

        vm.expectRevert(AgentPolicyVault.AgentIsOwner.selector);
        vault.registerAgent(owner, 1, 1, targets, future);

        vm.expectRevert(AgentPolicyVault.ZeroCap.selector);
        vault.registerAgent(agent2, 0, 1, targets, future);

        vm.expectRevert(AgentPolicyVault.ZeroCap.selector);
        vault.registerAgent(agent2, 1, 0, targets, future);

        vm.expectRevert(
            abi.encodeWithSelector(
                AgentPolicyVault.ExpiryInPast.selector, uint64(block.timestamp), uint64(block.timestamp)
            )
        );
        vault.registerAgent(agent2, 1, 1, targets, uint64(block.timestamp));

        address[] memory badTargets = new address[](1);
        badTargets[0] = address(0);
        vm.expectRevert(AgentPolicyVault.ZeroAddress.selector);
        vault.registerAgent(agent2, 1, 1, badTargets, future);
        vm.stopPrank();
    }

    function test_SetTargetAllowedAddAndRemove() public {
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, true);
        _pay(agent, owner, target2, 10e6);

        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, false);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TargetNotAllowed.selector, target2));
        vault.agentPay(owner, target2, 10e6);

        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.ZeroAddress.selector);
        vault.setTargetAllowed(agent, address(0), true);
    }

    function test_ReRegisterPreservesBucket() public {
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX); // 200e6 spent, 50e6 tokens left

        // Owner raises caps; the bucket balance must carry over, not refill.
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 300e6, targets, uint64(block.timestamp) + 7 days);

        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.bucketTokens, 50e6);
        assertEq(vault.remainingDailyAllowance(owner, agent), 50e6);

        _pay(agent, owner, target, 50e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);

        // A day later the bucket has refilled to the new, higher capacity.
        vm.warp(START_TS + 1 days);
        assertEq(vault.remainingDailyAllowance(owner, agent), 300e6);
        _pay(agent, owner, target, 300e6);
    }

    function test_LowerDailyCapBelowSpentSaturates() public {
        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX); // 200e6 spent, 50e6 tokens left

        // Owner lowers the daily cap below what is already spent: the
        // spent-equivalent (200e6) counts against the new cap, saturating
        // the bucket to zero rather than underflowing.
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, MAX_PER_TX, 150e6, targets, uint64(block.timestamp) + 7 days);

        assertEq(vault.remainingDailyAllowance(owner, agent), 0);
        (bool ok, AgentPolicyVault.PolicyViolation v) = vault.checkPolicy(owner, agent, target, 1);
        assertFalse(ok);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.ExceedsDailyCap));

        // Clean policy error, not an arithmetic panic.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);

        // After a day the lowered cap refills normally.
        vm.warp(START_TS + 1 days);
        assertEq(vault.remainingDailyAllowance(owner, agent), 150e6);
        _pay(agent, owner, target, MAX_PER_TX);
    }

    function test_OnlyOwnerManagesOwnAgents() public {
        // A stranger calling revoke/pause only affects their own (empty) scope.
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vault.revokeAgent(agent);
        vm.prank(stranger);
        vault.emergencyPause();

        // owner's agent still works.
        _pay(agent, owner, target, 10e6);
    }

    // ------------------------------------------------------------------
    // checkPolicy view
    // ------------------------------------------------------------------

    function test_CheckPolicyOk() public view {
        (bool ok, AgentPolicyVault.PolicyViolation v) = vault.checkPolicy(owner, agent, target, 10e6);
        assertTrue(ok);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.None));
    }

    function test_CheckPolicyReasons() public {
        (bool ok, AgentPolicyVault.PolicyViolation v) = vault.checkPolicy(owner, agent2, target, 10e6);
        assertFalse(ok);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.AgentNotActive));

        (, v) = vault.checkPolicy(owner, agent, target, 0);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.ZeroAmount));

        (, v) = vault.checkPolicy(owner, agent, address(0), 10e6);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.ZeroTarget));

        (, v) = vault.checkPolicy(owner, agent, target, MAX_PER_TX + 1);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.ExceedsPerTxCap));

        (, v) = vault.checkPolicy(owner, agent, rogueTarget, 10e6);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.TargetNotAllowed));

        _pay(agent, owner, target, MAX_PER_TX);
        _pay(agent, owner, target, MAX_PER_TX);
        (, v) = vault.checkPolicy(owner, agent, target, 50e6 + 1);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.ExceedsDailyCap));

        vm.prank(owner);
        vault.emergencyPause();
        (, v) = vault.checkPolicy(owner, agent, target, 10e6);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.OwnerPaused));
        vm.prank(owner);
        vault.unpause();

        vm.warp(START_TS + 7 days + 1);
        (, v) = vault.checkPolicy(owner, agent, target, 10e6);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.SessionExpired));
    }

    function test_CheckPolicyInsufficientBalance() public {
        vm.prank(owner);
        vault.withdraw(990e6);
        (bool ok, AgentPolicyVault.PolicyViolation v) = vault.checkPolicy(owner, agent, target, 20e6);
        assertFalse(ok);
        assertEq(uint8(v), uint8(AgentPolicyVault.PolicyViolation.InsufficientBalance));
    }

    // ------------------------------------------------------------------
    // Reentrancy
    // ------------------------------------------------------------------

    function test_ReentrancyBlocked() public {
        ReentrantToken evil = new ReentrantToken();
        AgentPolicyVault evilVault = new AgentPolicyVault(evil);

        evil.mint(owner, 1_000e6);
        vm.startPrank(owner);
        evil.approve(address(evilVault), 1_000e6);
        evilVault.deposit(1_000e6);
        address[] memory targets = new address[](1);
        targets[0] = target;
        evilVault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 1 days);
        vm.stopPrank();

        evil.arm(evilVault, owner, target);
        vm.prank(agent);
        evilVault.agentPay(owner, target, 10e6);

        // Every reentry attempt was blocked by the guard...
        assertFalse(evil.reenterDepositOk());
        assertFalse(evil.reenterWithdrawOk());
        assertFalse(evil.reenterPayOk());
        // ...and accounting is exact: paid once, debited once.
        assertEq(evil.balanceOf(target), 10e6);
        assertEq(evilVault.balances(owner), 1_000e6 - 10e6);
        assertEq(evil.balanceOf(address(evilVault)), 1_000e6 - 10e6);
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    function testFuzz_PolicyEnforcement(uint256 amount, uint256 maxPerTx, uint256 dailyCap) public {
        maxPerTx = bound(maxPerTx, 1, 1e12);
        dailyCap = bound(dailyCap, 1, 1e12);
        amount = bound(amount, 0, 2e12);

        address fAgent = makeAddr("fuzzAgent");
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(fAgent, maxPerTx, dailyCap, targets, uint64(block.timestamp) + 1 days);

        // Ensure balance never binds before policy checks in this fuzz.
        vm.startPrank(owner);
        for (uint256 i = 0; i < 200; ++i) token.faucet(); // 200 * 10,000e6 = 2e12
        token.approve(address(vault), 2e12);
        vault.deposit(2e12);
        vm.stopPrank();

        uint256 balBefore = vault.balances(owner);
        vm.prank(fAgent);
        if (amount == 0) {
            vm.expectRevert(AgentPolicyVault.ZeroAmount.selector);
            vault.agentPay(owner, target, amount);
        } else if (amount > maxPerTx) {
            vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, amount, maxPerTx));
            vault.agentPay(owner, target, amount);
        } else if (amount > dailyCap) {
            vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, amount, dailyCap));
            vault.agentPay(owner, target, amount);
        } else {
            vault.agentPay(owner, target, amount);
            assertEq(vault.balances(owner), balBefore - amount);
            assertEq(token.balanceOf(target), amount);
            AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, fAgent);
            assertEq(p.bucketTokens, dailyCap - amount);
            assertLe(p.bucketTokens, dailyCap);
        }
    }

    function testFuzz_SequentialSpendsRespectBucket(uint256 a, uint256 b, uint256 c, uint256 warpSecs) public {
        a = bound(a, 1, MAX_PER_TX);
        b = bound(b, 1, MAX_PER_TX);
        c = bound(c, 1, MAX_PER_TX);
        warpSecs = bound(warpSecs, 0, 2 days);

        uint256 paid = 0;
        paid += _tryPay(a);
        paid += _tryPay(b);
        vm.warp(block.timestamp + warpSecs);
        paid += _tryPay(c);

        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertLe(p.bucketTokens, DAILY_CAP);
        assertLe(vault.remainingDailyAllowance(owner, agent), DAILY_CAP);
        assertEq(vault.balances(owner), 1_000e6 - paid);
        assertEq(token.balanceOf(target), paid);
        assertEq(token.balanceOf(address(vault)), vault.balances(owner));
    }

    function _tryPay(uint256 amount) internal returns (uint256 paidAmount) {
        vm.prank(agent);
        try vault.agentPay(owner, target, amount) {
            return amount;
        } catch {
            return 0;
        }
    }
}

/// @notice Invariant handler: random deposits, withdrawals, payments and time
///         warps for a single owner/agent pair.
contract VaultHandler is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;
    address internal owner;
    address internal agent;
    address internal target;

    uint256 public ghostDeposited;
    uint256 public ghostWithdrawn;
    uint256 public ghostPaid;

    constructor(MockUSDG token_, AgentPolicyVault vault_, address owner_, address agent_, address target_) {
        token = token_;
        vault = vault_;
        owner = owner_;
        agent = agent_;
        target = target_;
    }

    function deposit(uint256 amount) external {
        amount = bound(amount, 1, 1_000e6);
        vm.startPrank(owner);
        token.faucet();
        token.approve(address(vault), amount);
        vault.deposit(amount);
        vm.stopPrank();
        ghostDeposited += amount;
    }

    function withdraw(uint256 amount) external {
        uint256 bal = vault.balances(owner);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(owner);
        vault.withdraw(amount);
        ghostWithdrawn += amount;
    }

    function pay(uint256 amount) external {
        amount = bound(amount, 1, 200e6);
        vm.prank(agent);
        try vault.agentPay(owner, target, amount) {
            ghostPaid += amount;
        } catch {}
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }
}

contract AgentPolicyVaultInvariantTest is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;
    VaultHandler internal handler;

    address internal owner = makeAddr("invOwner");
    address internal agent = makeAddr("invAgent");
    address internal target = makeAddr("invTarget");

    function setUp() public {
        vm.warp(1_700_000_000);
        token = new MockUSDG();
        vault = new AgentPolicyVault(token);

        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 100e6, 250e6, targets, uint64(block.timestamp) + 365 days);

        handler = new VaultHandler(token, vault, owner, agent, target);
        targetContract(address(handler));
    }

    /// @notice The vault's token holdings always exactly back owner balances.
    function invariant_Solvency() public view {
        assertEq(token.balanceOf(address(vault)), vault.balances(owner));
        assertEq(
            vault.balances(owner), handler.ghostDeposited() - handler.ghostWithdrawn() - handler.ghostPaid()
        );
    }

    /// @notice The bucket can never hold or offer more than its capacity.
    function invariant_BucketBounded() public view {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertLe(p.bucketTokens, p.dailyCap);
        assertLe(vault.remainingDailyAllowance(owner, agent), p.dailyCap);
    }
}
