// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSDG} from "../contracts/MockUSDG.sol";
import {AgentPolicyVault} from "../contracts/AgentPolicyVault.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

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

/// @notice ERC-20 that skims a 10% fee on every transfer (burned), to prove
///         balance-delta deposit accounting keeps the ledger exact.
/// @dev ERC-1271 signer whose validation always reverts (broken wallet).
contract Reverting1271Wallet {
    error WalletBroken();

    function isValidSignature(bytes32, bytes memory) external pure returns (bytes4) {
        revert WalletBroken();
    }
}

contract FeeToken is ERC20 {
    constructor() ERC20("FeeToken", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function feeOf(uint256 amount) public pure returns (uint256) {
        return amount / 10;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0) || to == address(0)) {
            super._update(from, to, value);
            return;
        }
        uint256 fee = feeOf(value);
        super._update(from, to, value - fee);
        if (fee > 0) super._update(from, address(0), fee);
    }
}

/// @notice ERC-20 that burns 100% of every transfer, for the zero-received
///         deposit guard.
contract FullFeeToken is ERC20 {
    constructor() ERC20("FullFee", "FULL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0) || to == address(0)) {
            super._update(from, to, value);
            return;
        }
        super._update(from, address(0), value);
    }
}

/// @notice ERC-20 with a blacklist, modelling a regulated stablecoin that
///         can freeze specific senders/recipients (e.g. real USDG).
contract BlacklistToken is ERC20 {
    error Blacklisted(address account);

    mapping(address account => bool) public blacklisted;

    constructor() ERC20("BlacklistToken", "BLK") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlacklisted(address account, bool value) external {
        blacklisted[account] = value;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && blacklisted[from]) revert Blacklisted(from);
        if (to != address(0) && blacklisted[to]) revert Blacklisted(to);
        super._update(from, to, value);
    }
}

/// @notice ERC-1271 contract signer: valid iff the signature recovers to its
///         configured EOA signer.
contract Mock1271Signer {
    address public signer;

    constructor(address signer_) {
        signer = signer_;
    }

    function isValidSignature(bytes32 hash, bytes memory signature) external view returns (bytes4) {
        (address recovered,,) = ECDSA.tryRecover(hash, signature);
        return recovered == signer ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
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

    function test_UnregisteredAgentAllowanceIsZero() public view {
        assertEq(vault.remainingDailyAllowance(owner, agent2), 0);
        assertFalse(vault.isTargetAllowed(owner, agent2, target));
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

    function test_HugeCapRefillNoOverflow() public {
        // Refill decomposition must stay exact and overflow-free even at
        // the uint256 ceiling (where cap * elapsed would overflow).
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent2, type(uint256).max, type(uint256).max, targets, uint64(block.timestamp) + 30 days);

        vm.prank(agent2);
        vault.agentPay(owner, target, 1_000e6); // drains 1,000e6 from a max bucket
        vm.warp(START_TS + 12 hours);
        // Half a window refills floor(max / 2), capped by headroom (1,000e6),
        // so the bucket is full again without any overflow.
        assertEq(vault.remainingDailyAllowance(owner, agent2), type(uint256).max);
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

        // Re-registering reactivates, but the revoke bumped the allowlist
        // epoch: the previously allowed target must be re-added through the
        // timelock before it can be paid again.
        _registerDefault(owner, agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TargetNotAllowed.selector, target));
        vault.agentPay(owner, target, 10e6);

        vm.warp(block.timestamp + 1 days);
        vault.activateTarget(owner, agent, target);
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
        // Adding a target is a limit increase: scheduled, not instant.
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, true);
        assertFalse(vault.isTargetAllowed(owner, agent, target2));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TargetNotAllowed.selector, target2));
        vault.agentPay(owner, target2, 10e6);

        // After the delay, anyone can activate it.
        vm.warp(block.timestamp + 1 days);
        vault.activateTarget(owner, agent, target2);
        assertTrue(vault.isTargetAllowed(owner, agent, target2));
        _pay(agent, owner, target2, 10e6);

        // Removal is instant.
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

        // Raising caps is timelocked: effective caps stay at the old values
        // and the bucket balance carries over, not refilled.
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 300e6, targets, uint64(block.timestamp) + 7 days);

        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, MAX_PER_TX);
        assertEq(p.dailyCap, DAILY_CAP);
        assertEq(p.bucketTokens, 50e6);
        assertEq(vault.remainingDailyAllowance(owner, agent), 50e6);

        _pay(agent, owner, target, 50e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsDailyCap.selector, 1, 0));
        vault.agentPay(owner, target, 1);

        // After the delay the increase executes; the bucket settles under
        // the old cap (250e6) and capacity grows to 300e6.
        vm.warp(START_TS + 1 days);
        vault.executePendingIncrease(owner, agent);
        p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, 500e6);
        assertEq(p.dailyCap, 300e6);
        assertEq(vault.remainingDailyAllowance(owner, agent), 250e6);
        _pay(agent, owner, target, 250e6);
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
    // Guardian (pause-only watchtower)
    // ------------------------------------------------------------------

    function test_GuardianPauseWorksOwnerWithdraws() public {
        address guardian = makeAddr("guardian");
        vm.prank(owner);
        vault.setGuardian(guardian);
        assertEq(vault.guardians(owner), guardian);

        vm.expectEmit(true, true, false, true, address(vault));
        emit AgentPolicyVault.GuardianPaused(owner, guardian);
        vm.prank(guardian);
        vault.guardianPause(owner);
        assertTrue(vault.paused(owner));

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.OwnerPaused.selector, owner));
        vault.agentPay(owner, target, 10e6);

        // Owner funds are never trapped by a guardian pause.
        vm.prank(owner);
        vault.withdraw(1_000e6);
        assertEq(vault.balances(owner), 0);
    }

    function test_GuardianCannotUnpauseOrMoveFunds() public {
        address guardian = makeAddr("guardian");
        vm.prank(owner);
        vault.setGuardian(guardian);
        vm.prank(guardian);
        vault.guardianPause(owner);

        // Guardian calling unpause only unpauses itself; owner stays paused.
        vm.prank(guardian);
        vault.unpause();
        assertTrue(vault.paused(owner));

        // Guardian cannot withdraw the owner's funds (its own balance is 0).
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.InsufficientBalance.selector, 0, 1));
        vault.withdraw(1);

        // Guardian cannot change the owner's policy: its registerAgent call
        // is scoped to itself, leaving the owner's agent untouched.
        address[] memory targets = new address[](1);
        targets[0] = rogueTarget;
        vm.prank(guardian);
        vault.registerAgent(agent, 1e12, 1e12, targets, uint64(block.timestamp) + 1 days);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, MAX_PER_TX);
        assertFalse(vault.isTargetAllowed(owner, agent, rogueTarget));

        // Only the owner lifts the pause.
        vm.prank(owner);
        vault.unpause();
        _pay(agent, owner, target, 10e6);
    }

    function test_GuardianReplacementAndRemoval() public {
        address guardian = makeAddr("guardian");
        address stranger = makeAddr("stranger");

        // No guardian set: nobody can guardian-pause.
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NotGuardian.selector, owner, stranger));
        vault.guardianPause(owner);

        vm.prank(owner);
        vault.setGuardian(guardian);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NotGuardian.selector, owner, stranger));
        vault.guardianPause(owner);

        // Replacing the guardian revokes the old one's power.
        address guardian2 = makeAddr("guardian2");
        vm.prank(owner);
        vault.setGuardian(guardian2);
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NotGuardian.selector, owner, guardian));
        vault.guardianPause(owner);
        vm.prank(guardian2);
        vault.guardianPause(owner);
        assertTrue(vault.paused(owner));

        // Removing (zero address) revokes guardian2 as well.
        vm.prank(owner);
        vault.setGuardian(address(0));
        vm.prank(guardian2);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NotGuardian.selector, owner, guardian2));
        vault.guardianPause(owner);
    }

    // ------------------------------------------------------------------
    // Timelocked increases
    // ------------------------------------------------------------------

    function test_IncreaseNotEffectiveBeforeDelay() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 1_000e6, targets, uint64(block.timestamp) + 7 days);

        // Agent cannot exploit the pending increase.
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, 500e6, MAX_PER_TX));
        vault.agentPay(owner, target, 500e6);

        // Execution before the delay reverts.
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentPolicyVault.IncreaseNotReady.selector, uint64(block.timestamp) + 1 days, uint64(block.timestamp)
            )
        );
        vault.executePendingIncrease(owner, agent);

        // One second before the delay ends it still reverts.
        vm.warp(block.timestamp + 1 days - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                AgentPolicyVault.IncreaseNotReady.selector, START_TS + 1 days, START_TS + 1 days - 1
            )
        );
        vault.executePendingIncrease(owner, agent);

        // At the delay, a third party can execute and the new caps apply.
        // The bucket settles under the old cap (250e6 tokens), then refills
        // toward the new 1,000e6 capacity.
        vm.warp(START_TS + 1 days);
        address keeper = makeAddr("keeper");
        vm.prank(keeper);
        vault.executePendingIncrease(owner, agent);
        assertEq(vault.remainingDailyAllowance(owner, agent), 250e6);
        _pay(agent, owner, target, 250e6);

        vm.warp(START_TS + 2 days);
        _pay(agent, owner, target, 500e6);
    }

    function test_DecreaseInstant() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 10e6, 20e6, targets, uint64(block.timestamp) + 7 days);

        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, 10e6);
        assertEq(p.dailyCap, 20e6);
        (,, , , bool exists) = vault.pendingIncreases(owner, agent);
        assertFalse(exists);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, 10e6 + 1, 10e6));
        vault.agentPay(owner, target, 10e6 + 1);
    }

    function test_CancelPendingIncrease() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 1_000e6, targets, uint64(block.timestamp) + 7 days);

        vm.prank(owner);
        vault.cancelPendingIncrease(agent);

        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingIncrease.selector, owner, agent));
        vault.executePendingIncrease(owner, agent);

        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, MAX_PER_TX);
        assertEq(p.dailyCap, DAILY_CAP);

        // Cancelling with nothing pending reverts.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingIncrease.selector, owner, agent));
        vault.cancelPendingIncrease(agent);
    }

    function test_StalePendingCancelledOnDecrease() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        uint64 expiry = START_TS + 7 days;

        // Schedule an increase.
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 1_000e6, targets, expiry);
        (,, , , bool exists) = vault.pendingIncreases(owner, agent);
        assertTrue(exists);

        // A later non-increase update (lower per-tx cap, same daily cap and
        // expiry) must cancel the stale pending increase.
        vm.expectEmit(true, true, false, true, address(vault));
        emit AgentPolicyVault.IncreaseCancelled(owner, agent);
        vm.prank(owner);
        vault.registerAgent(agent, 90e6, DAILY_CAP, targets, expiry);

        (,, , , exists) = vault.pendingIncreases(owner, agent);
        assertFalse(exists);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, 90e6);
        assertEq(p.dailyCap, DAILY_CAP);

        // Executing after the delay cannot resurrect the old scheduled caps.
        vm.warp(START_TS + 2 days);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingIncrease.selector, owner, agent));
        vault.executePendingIncrease(owner, agent);
        p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, 90e6);
        assertEq(p.dailyCap, DAILY_CAP);
        _pay(agent, owner, target, 90e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, 91e6, 90e6));
        vault.agentPay(owner, target, 91e6);

        // Equal-caps updates cancel a stale pending increase too.
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 1_000e6, targets, expiry);
        (,, , , exists) = vault.pendingIncreases(owner, agent);
        assertTrue(exists);
        vm.prank(owner);
        vault.registerAgent(agent, 90e6, DAILY_CAP, targets, expiry);
        (,, , , exists) = vault.pendingIncreases(owner, agent);
        assertFalse(exists);
    }

    function test_PendingIncreaseOverwriteResetsTimer() public {
        address[] memory targets = new address[](1);
        targets[0] = target;
        uint64 expiry = START_TS + 7 days;

        vm.prank(owner);
        vault.registerAgent(agent, 500e6, 1_000e6, targets, expiry);

        // Overwriting the pending increase resets its effective time.
        vm.warp(START_TS + 12 hours);
        vm.prank(owner);
        vault.registerAgent(agent, 600e6, 1_100e6, targets, expiry);
        (uint256 pMax, uint256 pDaily,, uint64 effectiveAt, bool exists) = vault.pendingIncreases(owner, agent);
        assertTrue(exists);
        assertEq(pMax, 600e6);
        assertEq(pDaily, 1_100e6);
        assertEq(effectiveAt, START_TS + 36 hours);

        vm.warp(START_TS + 1 days);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.IncreaseNotReady.selector, START_TS + 36 hours, START_TS + 1 days)
        );
        vault.executePendingIncrease(owner, agent);

        vm.warp(START_TS + 36 hours);
        vault.executePendingIncrease(owner, agent);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertEq(p.maxPerTx, 600e6);
        assertEq(p.dailyCap, 1_100e6);
    }

    function test_ExpiryExtensionTimelockedWhileLive() public {
        uint64 oldExpiry = START_TS + 7 days;
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, targets, oldExpiry + 30 days);

        // Extension is pending; the session still dies at the old expiry.
        vm.warp(oldExpiry + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.SessionExpired.selector, oldExpiry, oldExpiry + 1));
        vault.agentPay(owner, target, 10e6);

        // Executing the increase revives the session with the longer expiry.
        vault.executePendingIncrease(owner, agent);
        _pay(agent, owner, target, 10e6);
    }

    function test_ExpiryRevivalInstantAtOldCaps() public {
        vm.warp(START_TS + 7 days + 1); // session expired
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 500e6, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);

        // Revival is instant at the old per-tx cap; the raise is pending.
        _pay(agent, owner, target, MAX_PER_TX);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, 500e6, MAX_PER_TX));
        vault.agentPay(owner, target, 500e6);
    }

    function test_PendingTargetActivation() public {
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, true);

        vm.expectRevert(
            abi.encodeWithSelector(
                AgentPolicyVault.TargetNotReady.selector, uint64(block.timestamp) + 1 days, uint64(block.timestamp)
            )
        );
        vault.activateTarget(owner, agent, target2);

        vm.warp(block.timestamp + 1 days);
        vault.activateTarget(owner, agent, target2);
        _pay(agent, owner, target2, 10e6);

        // Activating again reverts: nothing pending.
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingTarget.selector, owner, agent, target2));
        vault.activateTarget(owner, agent, target2);
    }

    function test_TargetRemovalCancelsPending() public {
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, true);
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, false);

        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingTarget.selector, owner, agent, target2));
        vault.activateTarget(owner, agent, target2);
    }

    // ------------------------------------------------------------------
    // Allowlist epoch (no stale inheritance after revoke)
    // ------------------------------------------------------------------

    function test_RevokeEpochDropsStaleTargets() public {
        _pay(agent, owner, target, 10e6);
        assertTrue(vault.isTargetAllowed(owner, agent, target));
        uint256 epochBefore = vault.agentEpoch(owner, agent);

        vm.prank(owner);
        vault.revokeAgent(agent);
        assertEq(vault.agentEpoch(owner, agent), epochBefore + 1);
        assertFalse(vault.isTargetAllowed(owner, agent, target));

        // Re-register WITHOUT the old target: payment to it must revert.
        address[] memory noTargets = new address[](0);
        vm.prank(owner);
        vault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, noTargets, uint64(block.timestamp) + 7 days);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TargetNotAllowed.selector, target));
        vault.agentPay(owner, target, 10e6);
    }

    function test_StalePendingTargetCannotActivateAfterRevoke() public {
        vm.prank(owner);
        vault.setTargetAllowed(agent, target2, true); // scheduled in epoch 0

        vm.prank(owner);
        vault.revokeAgent(agent); // epoch -> 1

        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.NoPendingTarget.selector, owner, agent, target2));
        vault.activateTarget(owner, agent, target2);
    }

    // ------------------------------------------------------------------
    // Input guards
    // ------------------------------------------------------------------

    function test_SetTargetAllowedUnregisteredReverts() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner, agent2));
        vault.setTargetAllowed(agent2, target, true);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.AgentNotActive.selector, owner, agent2));
        vault.setTargetAllowed(agent2, target, false);
    }

    function test_RegisterVaultAsTargetReverts() public {
        address[] memory targets = new address[](1);
        targets[0] = address(vault);

        // Brand-new agent: the vault can never be an allowlisted target.
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.TargetIsVault.selector);
        vault.registerAgent(agent2, MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);
        assertEq(vault.getPolicy(owner, agent2).maxPerTx, 0);

        // Existing agent: mixed target list reverts and changes nothing.
        address[] memory mixed = new address[](2);
        mixed[0] = target2;
        mixed[1] = address(vault);
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.TargetIsVault.selector);
        vault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, mixed, uint64(block.timestamp) + 7 days);
        assertTrue(vault.isTargetAllowed(owner, agent, target));
        assertFalse(vault.isTargetAllowed(owner, agent, target2));
        (uint64 effectiveAt,) = vault.pendingTargets(owner, agent, target2);
        assertEq(effectiveAt, 0);
    }

    function test_SetTargetAllowedVaultReverts() public {
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.TargetIsVault.selector);
        vault.setTargetAllowed(agent, address(vault), true);

        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.TargetIsVault.selector);
        vault.setTargetAllowed(agent, address(vault), false);

        assertFalse(vault.isTargetAllowed(owner, agent, address(vault)));
        (uint64 effectiveAt,) = vault.pendingTargets(owner, agent, address(vault));
        assertEq(effectiveAt, 0);
    }

    function test_ActivateVaultTargetReverts() public {
        vm.expectRevert(AgentPolicyVault.TargetIsVault.selector);
        vault.activateTarget(owner, agent, address(vault));
    }

    function test_TooManyTargetsReverts() public {
        address[] memory targets = new address[](65);
        for (uint256 i = 0; i < 65; ++i) targets[i] = target;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.TooManyTargets.selector, 65, 64));
        vault.registerAgent(agent2, 1, 1, targets, uint64(block.timestamp) + 1 days);
    }

    function test_TimestampOverflowReverts() public {
        // Beyond uint64 range: range-checked cast reverts, never truncates.
        vm.warp(uint256(type(uint64).max) + 1);
        vm.expectRevert(AgentPolicyVault.TimestampOverflow.selector);
        vault.remainingDailyAllowance(owner, agent);
    }

    function test_EffectiveAtOverflowReverts() public {
        vm.warp(uint256(type(uint64).max) - 10);
        address[] memory targets = new address[](1);
        targets[0] = target;
        // Fresh agent near the uint64 ceiling, then a cap increase whose
        // effectiveAt (now + 1 day) would overflow.
        vm.prank(owner);
        vault.registerAgent(agent2, 1, 1, targets, type(uint64).max);
        vm.prank(owner);
        vm.expectRevert(AgentPolicyVault.TimestampOverflow.selector);
        vault.registerAgent(agent2, 2, 2, targets, type(uint64).max);
    }

    // ------------------------------------------------------------------
    // Fee-on-transfer accounting (balance-delta deposits)
    // ------------------------------------------------------------------

    function test_FeeOnTransferDepositCreditsReceived() public {
        FeeToken fee = new FeeToken();
        AgentPolicyVault feeVault = new AgentPolicyVault(fee);

        fee.mint(owner, 1_000e6);
        vm.startPrank(owner);
        fee.approve(address(feeVault), 1_000e6);
        vm.expectEmit(true, false, false, true, address(feeVault));
        emit AgentPolicyVault.Deposited(owner, 900e6, 900e6);
        feeVault.deposit(1_000e6); // 10% fee burned in transit
        vm.stopPrank();

        // Credited balance equals actual received amount; ledger is exact.
        assertEq(feeVault.balances(owner), 900e6);
        assertEq(fee.balanceOf(address(feeVault)), 900e6);

        // Agent payment: bucket/balance debited in full, target nets the fee.
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        feeVault.registerAgent(agent, 100e6, 250e6, targets, uint64(block.timestamp) + 1 days);
        vm.prank(agent);
        feeVault.agentPay(owner, target, 100e6);
        assertEq(fee.balanceOf(target), 90e6);
        assertEq(feeVault.balances(owner), 800e6);
        assertEq(fee.balanceOf(address(feeVault)), feeVault.balances(owner));

        // Withdrawal: ledger debited in full, owner nets the fee.
        vm.prank(owner);
        feeVault.withdraw(800e6);
        assertEq(fee.balanceOf(owner), 720e6);
        assertEq(feeVault.balances(owner), 0);
        assertEq(fee.balanceOf(address(feeVault)), 0);
    }

    function test_ZeroReceivedDepositReverts() public {
        FullFeeToken full = new FullFeeToken();
        AgentPolicyVault fullVault = new AgentPolicyVault(full);
        full.mint(owner, 1_000e6);
        vm.startPrank(owner);
        full.approve(address(fullVault), 1_000e6);
        vm.expectRevert(AgentPolicyVault.ZeroReceived.selector);
        fullVault.deposit(1_000e6);
        vm.stopPrank();
        assertEq(fullVault.balances(owner), 0);
    }

    // ------------------------------------------------------------------
    // Blacklist token behaviour (regulated stablecoin freeze)
    // ------------------------------------------------------------------

    function _blacklistVault() internal returns (BlacklistToken blk, AgentPolicyVault blkVault) {
        blk = new BlacklistToken();
        blkVault = new AgentPolicyVault(blk);
        blk.mint(owner, 1_000e6);
        vm.startPrank(owner);
        blk.approve(address(blkVault), 1_000e6);
        blkVault.deposit(1_000e6);
        address[] memory targets = new address[](1);
        targets[0] = target;
        blkVault.registerAgent(agent, MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);
        vm.stopPrank();
    }

    function test_BlacklistedTargetPaymentRevertsCleanly() public {
        (BlacklistToken blk, AgentPolicyVault blkVault) = _blacklistVault();
        blk.setBlacklisted(target, true);

        AgentPolicyVault.AgentPolicy memory before = blkVault.getPolicy(owner, agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(BlacklistToken.Blacklisted.selector, target));
        blkVault.agentPay(owner, target, 10e6);

        // The revert is atomic: ledger, bucket and holdings are untouched.
        assertEq(blkVault.balances(owner), 1_000e6);
        assertEq(blk.balanceOf(address(blkVault)), 1_000e6);
        assertEq(blk.balanceOf(target), 0);
        AgentPolicyVault.AgentPolicy memory afterP = blkVault.getPolicy(owner, agent);
        assertEq(afterP.bucketTokens, before.bucketTokens);
        assertEq(afterP.lastRefill, before.lastRefill);

        // Owner actions that do not pay the blacklisted target still work.
        vm.prank(owner);
        blkVault.withdraw(400e6);
        assertEq(blkVault.balances(owner), 600e6);
        assertEq(blk.balanceOf(owner), 400e6);

        // Once unblacklisted, payments flow again.
        blk.setBlacklisted(target, false);
        vm.prank(agent);
        blkVault.agentPay(owner, target, 10e6);
        assertEq(blk.balanceOf(target), 10e6);
    }

    function test_BlacklistedOwnerDepositWithdrawRevertCleanly() public {
        (BlacklistToken blk, AgentPolicyVault blkVault) = _blacklistVault();
        blk.mint(owner, 100e6);
        blk.setBlacklisted(owner, true);

        // Deposits from a blacklisted owner revert with no credit.
        vm.startPrank(owner);
        blk.approve(address(blkVault), 100e6);
        vm.expectRevert(abi.encodeWithSelector(BlacklistToken.Blacklisted.selector, owner));
        blkVault.deposit(100e6);
        vm.stopPrank();
        assertEq(blkVault.balances(owner), 1_000e6);
        assertEq(blk.balanceOf(address(blkVault)), 1_000e6);

        // Withdrawals to a blacklisted owner revert with no debit.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(BlacklistToken.Blacklisted.selector, owner));
        blkVault.withdraw(100e6);
        assertEq(blkVault.balances(owner), 1_000e6);
        assertEq(blk.balanceOf(address(blkVault)), 1_000e6);

        // Non-token owner actions still work; agent payments out of the
        // vault's holdings are unaffected by the owner's blacklist status
        // (the token sees the vault as sender).
        vm.prank(owner);
        blkVault.emergencyPause();
        vm.prank(owner);
        blkVault.unpause();
        vm.prank(agent);
        blkVault.agentPay(owner, target, 10e6);
        assertEq(blk.balanceOf(target), 10e6);

        // After unblacklisting, the owner can withdraw normally.
        blk.setBlacklisted(owner, false);
        vm.prank(owner);
        blkVault.withdraw(990e6);
        assertEq(blkVault.balances(owner), 0);
        assertEq(blk.balanceOf(owner), 100e6 + 990e6);
    }

    // ------------------------------------------------------------------
    // EIP-712 signed payments
    // ------------------------------------------------------------------

    uint256 internal constant AGENT_PK = 0xA11CE;

    function _signIntent(
        address owner_,
        address agent_,
        address target_,
        uint256 amount,
        uint256 nonce,
        uint256 deadline,
        uint256 pk
    ) internal view returns (bytes memory) {
        bytes32 digest = vault.hashPaymentIntent(owner_, agent_, target_, amount, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _registerSignerAgent() internal returns (address signerAgent) {
        signerAgent = vm.addr(AGENT_PK);
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(signerAgent, MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);
    }

    function test_Reverting1271SignerRejectedCleanly() public {
        Reverting1271Wallet broken = new Reverting1271Wallet();
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.startPrank(owner);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(1_000e6);
        vault.registerAgent(address(broken), 25e6, 100e6, targets, uint64(block.timestamp) + 7 days);
        vm.stopPrank();

        // The signer's revert must surface as InvalidSignature, never as
        // the wallet's own error, and must not consume the nonce.
        uint256 ownerBalBefore = vault.balances(owner);
        uint256 targetBalBefore = token.balanceOf(target);
        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, address(broken), target, 10e6, 0, block.timestamp + 1 hours, hex"1234");
        assertEq(vault.getPolicy(owner, address(broken)).nonce, 0);
        assertEq(vault.balances(owner), ownerBalBefore);
        assertEq(token.balanceOf(target), targetBalBefore);
    }

    function test_EIP712DomainAndForkRebuild() public {
        (bytes1 fields, string memory name, string memory version, uint256 chainId, address verifying,,) =
            vault.eip712Domain();
        assertEq(fields, hex"0f");
        assertEq(name, "GuardRailPay");
        assertEq(version, "1");
        assertEq(chainId, block.chainid);
        assertEq(verifying, address(vault));

        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digestBefore = vault.hashPaymentIntent(owner, signerAgent, target, 10e6, 0, deadline);

        // After a chain-id change the separator rebuilds: digests change,
        // the domain reports the new chain, and fresh signatures verify.
        vm.chainId(46_630);
        bytes32 digestAfter = vault.hashPaymentIntent(owner, signerAgent, target, 10e6, 0, deadline);
        assertTrue(digestAfter != digestBefore);
        (,, , uint256 chainIdAfter,,,) = vault.eip712Domain();
        assertEq(chainIdAfter, 46_630);

        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);
        assertEq(token.balanceOf(target), 10e6);
    }

    function test_SignedPaymentViaRelayer() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);

        address relayer = makeAddr("relayer");
        vm.expectEmit(true, true, true, true, address(vault));
        emit AgentPolicyVault.AgentPaid(owner, signerAgent, target, 10e6, DAILY_CAP - 10e6);
        vm.prank(relayer);
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);

        assertEq(token.balanceOf(target), 10e6);
        assertEq(vault.balances(owner), 1_000e6 - 10e6);
        assertEq(vault.getPolicy(owner, signerAgent).nonce, 1);
    }

    function test_SignedPaymentReplayFails() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);

        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.InvalidNonce.selector, 1, 0));
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);
    }

    function test_CancelNonceInvalidatesSignature() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);

        // Agent cancels its own outstanding intents.
        vm.prank(signerAgent);
        vault.cancelNonce(owner, signerAgent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.InvalidNonce.selector, 1, 0));
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);

        // A fresh signature at the new nonce works.
        bytes memory sig2 = _signIntent(owner, signerAgent, target, 10e6, 1, deadline, AGENT_PK);
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 1, deadline, sig2);

        // Owner can cancel too; strangers cannot.
        vm.prank(owner);
        vault.cancelNonce(owner, signerAgent);
        assertEq(vault.getPolicy(owner, signerAgent).nonce, 3);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(AgentPolicyVault.NotAuthorized.selector);
        vault.cancelNonce(owner, signerAgent);
    }

    function test_SignedPaymentExpiredDeadline() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);

        vm.warp(deadline); // last valid second
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);

        bytes memory sig2 = _signIntent(owner, signerAgent, target, 10e6, 1, deadline, AGENT_PK);
        vm.warp(deadline + 1);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.SignatureExpired.selector, deadline, deadline + 1)
        );
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 1, deadline, sig2);
    }

    function test_SignedPaymentWrongChainFails() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;

        // Digest built for chain 999 instead of the deployment chain.
        bytes32 domainSep = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("GuardRailPay")),
                keccak256(bytes("1")),
                uint256(999),
                address(vault)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(vault.PAYMENT_INTENT_TYPEHASH(), owner, signerAgent, target, 10e6, uint256(0), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSep, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);
    }

    function test_SignedPaymentWrongVaultFails() public {
        address signerAgent = _registerSignerAgent();
        AgentPolicyVault otherVault = new AgentPolicyVault(token);
        uint256 deadline = block.timestamp + 1 hours;

        bytes32 digest = otherVault.hashPaymentIntent(owner, signerAgent, target, 10e6, 0, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_PK, digest);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig);
    }

    function test_RelayerCannotAlterIntent() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);

        // Altered amount.
        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, signerAgent, target, 99e6, 0, deadline, sig);
        // Altered target.
        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, signerAgent, rogueTarget, 10e6, 0, deadline, sig);
        // Altered owner.
        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner2, signerAgent, target, 10e6, 0, deadline, sig);
    }

    function test_SignedPaymentPolicyChecksApply() public {
        address signerAgent = _registerSignerAgent();
        uint256 deadline = block.timestamp + 1 hours;

        // Over per-tx cap: valid signature, policy still blocks.
        bytes memory sig = _signIntent(owner, signerAgent, target, MAX_PER_TX + 1, 0, deadline, AGENT_PK);
        vm.expectRevert(
            abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, MAX_PER_TX + 1, MAX_PER_TX)
        );
        vault.agentPayWithSignature(owner, signerAgent, target, MAX_PER_TX + 1, 0, deadline, sig);

        // Paused: valid signature, kill-switch still blocks.
        bytes memory sig2 = _signIntent(owner, signerAgent, target, 10e6, 0, deadline, AGENT_PK);
        vm.prank(owner);
        vault.emergencyPause();
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.OwnerPaused.selector, owner));
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig2);
        vm.prank(owner);
        vault.unpause();

        // Revoked: signature dies with the agent (nonce bumped by revoke).
        vm.prank(owner);
        vault.revokeAgent(signerAgent);
        vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.InvalidNonce.selector, 1, 0));
        vault.agentPayWithSignature(owner, signerAgent, target, 10e6, 0, deadline, sig2);
    }

    function test_ERC1271SignerPayment() public {
        Mock1271Signer mock = new Mock1271Signer(vm.addr(AGENT_PK));
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(address(mock), MAX_PER_TX, DAILY_CAP, targets, uint64(block.timestamp) + 7 days);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, address(mock), target, 10e6, 0, deadline, AGENT_PK);
        vault.agentPayWithSignature(owner, address(mock), target, 10e6, 0, deadline, sig);
        assertEq(token.balanceOf(target), 10e6);

        // Signature from the wrong key: ERC-1271 returns the invalid magic.
        bytes memory badSig = _signIntent(owner, address(mock), target, 10e6, 1, deadline, 0xBAD);
        vm.expectRevert(AgentPolicyVault.InvalidSignature.selector);
        vault.agentPayWithSignature(owner, address(mock), target, 10e6, 1, deadline, badSig);
    }

    function testFuzz_SignedPaymentAmounts(uint256 amount) public {
        address signerAgent = _registerSignerAgent();
        amount = bound(amount, 0, 2 * MAX_PER_TX);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signIntent(owner, signerAgent, target, amount, 0, deadline, AGENT_PK);

        if (amount == 0) {
            vm.expectRevert(AgentPolicyVault.ZeroAmount.selector);
            vault.agentPayWithSignature(owner, signerAgent, target, amount, 0, deadline, sig);
        } else if (amount > MAX_PER_TX) {
            vm.expectRevert(abi.encodeWithSelector(AgentPolicyVault.ExceedsPerTxCap.selector, amount, MAX_PER_TX));
            vault.agentPayWithSignature(owner, signerAgent, target, amount, 0, deadline, sig);
        } else {
            vault.agentPayWithSignature(owner, signerAgent, target, amount, 0, deadline, sig);
            assertEq(token.balanceOf(target), amount);
            assertEq(vault.getPolicy(owner, signerAgent).nonce, 1);
        }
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

/// @notice Invariant handler: random deposits, withdrawals, payments (direct
///         and EIP-712 signed), cap changes, revoke/re-register cycles,
///         guardian pauses and time warps for a single owner/agent pair.
///         Every successful payment is recorded with its timestamp, and the
///         daily-cap timeline is recorded alongside, so the rolling-window
///         velocity bound can be asserted over the full payment history.
contract VaultHandler is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;
    address internal owner;
    address internal agent;
    address internal target;
    uint256 internal agentPk;

    uint256 public ghostDeposited;
    uint256 public ghostWithdrawn;
    uint256 public ghostPaid;

    uint256[] public paymentTimestamps;
    uint256[] public paymentAmounts;
    uint256[] public paymentSeqs;
    uint256[] public capTimestamps;
    uint256[] public capValues;
    uint256[] public capSeqs;
    uint256 internal seqCounter;

    constructor(
        MockUSDG token_,
        AgentPolicyVault vault_,
        address owner_,
        address agent_,
        address target_,
        uint256 agentPk_
    ) {
        token = token_;
        vault = vault_;
        owner = owner_;
        agent = agent_;
        target = target_;
        agentPk = agentPk_;
        _recordCap();
    }

    function paymentCount() external view returns (uint256) {
        return paymentTimestamps.length;
    }

    function capPointCount() external view returns (uint256) {
        return capTimestamps.length;
    }

    function _recordPayment(uint256 amount) internal {
        paymentTimestamps.push(block.timestamp);
        paymentAmounts.push(amount);
        paymentSeqs.push(++seqCounter);
        ghostPaid += amount;
    }

    function _recordCap() internal {
        uint256 cap = vault.getPolicy(owner, agent).dailyCap;
        uint256 n = capValues.length;
        if (n == 0 || capValues[n - 1] != cap) {
            capTimestamps.push(block.timestamp);
            capValues.push(cap);
            capSeqs.push(++seqCounter);
        }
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
            _recordPayment(amount);
        } catch {}
    }

    /// @notice Signed payment via a relayer (this handler), recording the
    ///         payment exactly like a direct one when it succeeds.
    function paySigned(uint256 amount) external {
        amount = bound(amount, 1, 200e6);
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = vault.hashPaymentIntent(owner, agent, target, amount, p.nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentPk, digest);
        try vault.agentPayWithSignature(owner, agent, target, amount, p.nonce, deadline, abi.encodePacked(r, s, v)) {
            _recordPayment(amount);
        } catch {}
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }

    /// @notice Lower caps (instant) — stresses the saturating bucket clamp.
    function lowerCaps(uint256 maxPerTx, uint256 dailyCap) external {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        maxPerTx = bound(maxPerTx, 1, p.maxPerTx);
        dailyCap = bound(dailyCap, 1, p.dailyCap);
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, maxPerTx, dailyCap, targets, uint64(block.timestamp) + 365 days);
        _recordCap();
    }

    /// @notice Raise caps (schedules a timelocked increase).
    function raiseCaps(uint256 maxPerTx, uint256 dailyCap) external {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        maxPerTx = bound(maxPerTx, p.maxPerTx, 500e6);
        dailyCap = bound(dailyCap, p.dailyCap, 1_000e6);
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, maxPerTx, dailyCap, targets, uint64(block.timestamp) + 365 days);
        _recordCap();
    }

    /// @notice Execute a matured increase if one is pending.
    function executeIncrease() external {
        try vault.executePendingIncrease(owner, agent) {} catch {}
        _recordCap();
    }

    /// @notice Revoke the agent (epoch + nonce bump; bucket persists).
    function revoke() external {
        vm.prank(owner);
        vault.revokeAgent(agent);
        _recordCap();
    }

    /// @notice Re-register after a revoke at the current caps; the target is
    ///         re-scheduled under the new epoch.
    function reregister() external {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        if (p.maxPerTx == 0) return;
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, p.maxPerTx, p.dailyCap, targets, uint64(block.timestamp) + 365 days);
        _recordCap();
    }

    /// @notice Activate the re-scheduled target once its delay has passed.
    function activateTarget() external {
        try vault.activateTarget(owner, agent, target) {} catch {}
    }

    /// @notice Guardian pause / owner unpause interleavings.
    function guardianPause() external {
        vm.prank(owner);
        vault.setGuardian(address(this));
        vault.guardianPause(owner);
    }

    function unpause() external {
        vm.prank(owner);
        vault.unpause();
    }
}

contract AgentPolicyVaultInvariantTest is Test {
    MockUSDG internal token;
    AgentPolicyVault internal vault;
    VaultHandler internal handler;

    address internal owner = makeAddr("invOwner");
    uint256 internal constant INV_AGENT_PK = 0xB0B;
    address internal agent;
    address internal target = makeAddr("invTarget");

    function setUp() public {
        vm.warp(1_700_000_000);
        agent = vm.addr(INV_AGENT_PK);
        token = new MockUSDG();
        vault = new AgentPolicyVault(token);

        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 100e6, 250e6, targets, uint64(block.timestamp) + 365 days);

        handler = new VaultHandler(token, vault, owner, agent, target, INV_AGENT_PK);
        targetContract(address(handler));
    }

    /// @notice The vault's token holdings always exactly back owner balances.
    function invariant_Solvency() public view {
        assertEq(token.balanceOf(address(vault)), vault.balances(owner));
        assertEq(
            vault.balances(owner), handler.ghostDeposited() - handler.ghostWithdrawn() - handler.ghostPaid()
        );
    }

    /// @notice The bucket can never hold or offer more than its capacity,
    ///         including after cap lowerings and executed increases.
    function invariant_BucketBounded() public view {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertLe(p.bucketTokens, p.dailyCap);
        assertLe(vault.remainingDailyAllowance(owner, agent), p.dailyCap);
    }

    /// @notice Effective caps never exceed the maximum the owner ever set
    ///         through the handler (500e6 per-tx, 1,000e6 daily).
    function invariant_CapsBounded() public view {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertLe(p.maxPerTx, 500e6);
        assertLe(p.dailyCap, 1_000e6);
    }

    /// @notice Regression for the shrunk counterexample found under
    ///         coverage: pay 2 units, then lower the daily cap to 1 at the
    ///         same timestamp. The payment's window bound must use the cap
    ///         in effect when it executed (250e6), not the later cap.
    function test_RollingBoundSameTimestampCapLower() public {
        handler.deposit(509);
        handler.paySigned(2);
        handler.lowerCaps(0, 0);
        assertEq(handler.paymentCount(), 1);
        assertEq(vault.getPolicy(owner, agent).dailyCap, 1);
        invariant_RollingWindowVelocityBound();
    }

    /// @notice Headline velocity proof: over every payment-anchored window
    ///         [t_i, t_j] of the recorded history (direct and signed
    ///         payments, across cap changes and revoke/re-register cycles),
    ///         total spend is bounded by the token-bucket envelope
    ///         `maxCapInWindow + maxCapInWindow * (t_j - t_i) / 86400`,
    ///         where maxCapInWindow is the largest daily cap in effect at
    ///         any point of the window. Payment-anchored windows suffice:
    ///         any window's spend is a sum over a payment subsequence, and
    ///         anchoring to its first/last payments only tightens the bound.
    function invariant_RollingWindowVelocityBound() public view {
        uint256 n = handler.paymentCount();
        if (n == 0) return;
        uint256 capPoints = handler.capPointCount();

        uint256[] memory prefix = new uint256[](n + 1);
        for (uint256 i = 0; i < n; ++i) {
            prefix[i + 1] = prefix[i] + handler.paymentAmounts(i);
        }

        for (uint256 i = 0; i < n; ++i) {
            uint256 t0 = handler.paymentTimestamps(i);
            uint256 seqI = handler.paymentSeqs(i);
            // Cap in effect when payment i executed (latest cap point with
            // sequence before it), then fold in cap changes that took
            // effect before each window-ending payment. Sequence order
            // matters: a cap lowered at the same timestamp *after* a
            // payment must not shrink that payment's window bound.
            uint256 maxCap = 0;
            uint256 k = 0;
            while (k < capPoints && handler.capSeqs(k) < seqI) {
                maxCap = handler.capValues(k);
                ++k;
            }
            for (uint256 j = i; j < n; ++j) {
                uint256 t1 = handler.paymentTimestamps(j);
                uint256 seqJ = handler.paymentSeqs(j);
                while (k < capPoints && handler.capSeqs(k) < seqJ) {
                    uint256 cap = handler.capValues(k);
                    if (cap > maxCap) maxCap = cap;
                    ++k;
                }
                uint256 spent = prefix[j + 1] - prefix[i];
                uint256 boundAmt = maxCap + (maxCap * (t1 - t0)) / 86_400;
                assertLe(spent, boundAmt);
            }
        }
    }
}

/// @notice Invariant handler for the fee-on-transfer vault: deposits credit
///         the received (post-fee) amount; withdrawals and payments debit in
///         full while the recipient nets the fee.
contract FeeVaultHandler is Test {
    FeeToken internal token;
    AgentPolicyVault internal vault;
    address internal owner;
    address internal agent;
    address internal target;

    uint256 public ghostCredited;
    uint256 public ghostWithdrawn;
    uint256 public ghostPaid;

    constructor(FeeToken token_, AgentPolicyVault vault_, address owner_, address agent_, address target_) {
        token = token_;
        vault = vault_;
        owner = owner_;
        agent = agent_;
        target = target_;
    }

    function deposit(uint256 amount) external {
        amount = bound(amount, 10, 1_000e6);
        token.mint(owner, amount);
        vm.startPrank(owner);
        token.approve(address(vault), amount);
        vault.deposit(amount);
        vm.stopPrank();
        ghostCredited += amount - token.feeOf(amount);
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

    function lowerDailyCap(uint256 dailyCap) external {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        dailyCap = bound(dailyCap, 1, p.dailyCap);
        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, p.maxPerTx, dailyCap, targets, uint64(block.timestamp) + 365 days);
    }
}

contract FeeVaultInvariantTest is Test {
    FeeToken internal token;
    AgentPolicyVault internal vault;
    FeeVaultHandler internal handler;

    address internal owner = makeAddr("feeOwner");
    address internal agent = makeAddr("feeAgent");
    address internal target = makeAddr("feeTarget");

    function setUp() public {
        vm.warp(1_700_000_000);
        token = new FeeToken();
        vault = new AgentPolicyVault(token);

        address[] memory targets = new address[](1);
        targets[0] = target;
        vm.prank(owner);
        vault.registerAgent(agent, 100e6, 250e6, targets, uint64(block.timestamp) + 365 days);

        handler = new FeeVaultHandler(token, vault, owner, agent, target);
        targetContract(address(handler));
    }

    /// @notice With a fee-on-transfer token, vault holdings still exactly
    ///         back the owner's credited balance at all times.
    function invariant_FeeSolvency() public view {
        assertEq(token.balanceOf(address(vault)), vault.balances(owner));
        assertEq(
            vault.balances(owner), handler.ghostCredited() - handler.ghostWithdrawn() - handler.ghostPaid()
        );
    }

    /// @notice Bucket bounds hold under fee-token payments and cap lowerings.
    function invariant_FeeBucketBounded() public view {
        AgentPolicyVault.AgentPolicy memory p = vault.getPolicy(owner, agent);
        assertLe(p.bucketTokens, p.dailyCap);
        assertLe(vault.remainingDailyAllowance(owner, agent), p.dailyCap);
    }
}
