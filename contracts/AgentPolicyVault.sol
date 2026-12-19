// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title AgentPolicyVault
/// @notice Non-custodial vault that lets an owner fund AI agents under strict,
///         onchain-enforced spending policies.
/// @dev Design summary:
///      - Owners deposit USDG and keep a per-owner balance inside the vault.
///      - An owner registers agent addresses (session keys) with a policy:
///        a per-transaction cap, a rolling velocity cap enforced by a token
///        bucket (capacity = daily cap, refill = daily cap per 24h), a
///        target allowlist, and a session expiry.
///      - `agentPay` is the only way an agent can move funds. Every policy
///        rule is checked onchain before any token moves; violations revert
///        with descriptive custom errors, and `checkPolicy` exposes the same
///        checks as a view so agents and UIs can pre-flight a payment and log
///        a would-be violation without sending a doomed transaction.
///      - Kill-switches are per-owner: `emergencyPause` freezes all of the
///        owner's agents, `revokeAgent` disables one agent. Neither can trap
///        funds: `withdraw` always works for the owner, paused or not.
///      - There is no admin, no upgrade path, and no way for one owner's
///        agents to touch another owner's balance. The token address is
///        immutable, set once at construction.
///      - All state changes follow checks-effects-interactions and every
///        fund-moving entry point is `nonReentrant`, so even a callback-
///        bearing token cannot reenter mid-payment.
contract AgentPolicyVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Token-bucket refill period: the bucket refills by `dailyCap`
    ///         over this many seconds (24 hours), continuously.
    uint64 public constant WINDOW = 1 days;

    /// @notice The ERC-20 this vault custodies (USDG in production, a mock on testnet).
    IERC20 public immutable token;

    /// @notice Spendable balance per owner, in token base units.
    mapping(address owner => uint256) public balances;

    /// @notice Per-owner kill-switch. While true, that owner's agents cannot pay.
    mapping(address owner => bool) public paused;

    struct AgentPolicy {
        uint256 maxPerTx; // hard cap on a single agentPay
        uint256 dailyCap; // token-bucket capacity: max burst + refill budget per 24h
        uint256 bucketTokens; // tokens available at `lastRefill` (never exceeds dailyCap)
        uint64 lastRefill; // timestamp of the last bucket update
        uint64 expiry; // session valid while block.timestamp <= expiry
        bool active; // false after revokeAgent; re-registering reactivates
    }

    /// @notice Spending policy per (owner, agent) pair.
    mapping(address owner => mapping(address agent => AgentPolicy)) public policies;

    /// @notice Target allowlist per (owner, agent, target).
    mapping(address owner => mapping(address agent => mapping(address target => bool))) public allowedTargets;

    /// @notice Reason codes returned by `checkPolicy`, in evaluation order.
    enum PolicyViolation {
        None,
        OwnerPaused,
        AgentNotActive,
        SessionExpired,
        ZeroAmount,
        ZeroTarget,
        ExceedsPerTxCap,
        TargetNotAllowed,
        ExceedsDailyCap,
        InsufficientBalance
    }

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    event Deposited(address indexed owner, uint256 amount, uint256 newBalance);
    event Withdrawn(address indexed owner, uint256 amount, uint256 newBalance);
    event AgentRegistered(
        address indexed owner, address indexed agent, uint256 maxPerTx, uint256 dailyCap, uint64 expiry
    );
    event AgentRevoked(address indexed owner, address indexed agent);
    event TargetAllowanceChanged(address indexed owner, address indexed agent, address indexed target, bool allowed);
    event Paused(address indexed owner);
    event Unpaused(address indexed owner);
    event AgentPaid(
        address indexed owner, address indexed agent, address indexed target, uint256 amount, uint256 bucketRemaining
    );

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------

    error ZeroAmount();
    error ZeroAddress();
    error AgentIsOwner();
    error ZeroCap();
    error ExpiryInPast(uint64 expiry, uint64 currentTime);
    error InsufficientBalance(uint256 available, uint256 required);
    error OwnerPaused(address owner);
    error AgentNotActive(address owner, address agent);
    error SessionExpired(uint64 expiry, uint64 currentTime);
    error ExceedsPerTxCap(uint256 amount, uint256 cap);
    error ExceedsDailyCap(uint256 amount, uint256 remaining);
    error TargetNotAllowed(address target);

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    // ------------------------------------------------------------------
    // Token bucket (rolling velocity cap)
    // ------------------------------------------------------------------

    /// @dev Tokens available right now: stored tokens plus refill accrued
    ///      since `lastRefill` at `dailyCap / WINDOW` per second, capped at
    ///      `dailyCap`. Refill uses `Math.mulDiv` (512-bit intermediate) and
    ///      floors, so rounding always favours the vault. Spend over any
    ///      interval of length T is bounded by `dailyCap + dailyCap * T /
    ///      WINDOW`; there is no fixed boundary to straddle.
    function _available(AgentPolicy storage policy, uint64 nowTs) internal view returns (uint256) {
        uint256 cap = policy.dailyCap;
        if (cap == 0) return 0;
        uint256 tokens = policy.bucketTokens;
        if (tokens >= cap) return cap;
        uint64 elapsed = nowTs - policy.lastRefill;
        if (elapsed == 0) return tokens;
        uint256 refill = elapsed >= WINDOW ? cap : Math.mulDiv(cap, elapsed, WINDOW);
        uint256 headroom = cap - tokens;
        return tokens + (refill > headroom ? headroom : refill);
    }

    /// @dev Settle the bucket to `nowTs` (apply accrued refill, clamp to
    ///      capacity) and return the available tokens.
    function _updateBucket(AgentPolicy storage policy, uint64 nowTs) internal returns (uint256 available) {
        available = _available(policy, nowTs);
        policy.bucketTokens = available;
        policy.lastRefill = nowTs;
    }

    // ------------------------------------------------------------------
    // Owner funding
    // ------------------------------------------------------------------

    /// @notice Deposit `amount` of the vault token into the caller's balance.
    /// @dev Caller must have approved the vault for at least `amount`.
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        balances[msg.sender] += amount;
        emit Deposited(msg.sender, amount, balances[msg.sender]);
    }

    /// @notice Withdraw `amount` from the caller's balance back to the caller.
    /// @dev Always available to the owner, including while paused or after
    ///      revoking every agent: owner funds can never be trapped.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 bal = balances[msg.sender];
        if (amount > bal) revert InsufficientBalance(bal, amount);
        balances[msg.sender] = bal - amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount, balances[msg.sender]);
    }

    // ------------------------------------------------------------------
    // Policy management (owner only; scoped to msg.sender's own agents)
    // ------------------------------------------------------------------

    /// @notice Register (or update) an agent session key and its spending policy.
    /// @dev A brand-new agent starts with a full bucket. Updating an existing
    ///      agent first settles the bucket under the old cap, so accrued
    ///      refill is never recomputed retroactively at a new rate. Lowering
    ///      `dailyCap` preserves the saturating-remaining behaviour: tokens
    ///      shrink by the cap reduction (floor zero), exactly as if the
    ///      amount already spent this period counted against the new cap.
    ///      Raising `dailyCap` leaves current tokens untouched; only the
    ///      capacity and future refill rate grow. Each address in `targets`
    ///      is marked allowed; targets not listed keep their previous
    ///      setting (use `setTargetAllowed` to remove one).
    /// @param agent The agent/session-key address allowed to call `agentPay`.
    /// @param maxPerTx Maximum amount for a single payment. Must be > 0.
    /// @param dailyCap Token-bucket capacity and 24h refill budget. Must be > 0.
    /// @param targets Recipient addresses the agent may pay.
    /// @param expiry Session expiry; valid while block.timestamp <= expiry.
    function registerAgent(address agent, uint256 maxPerTx, uint256 dailyCap, address[] calldata targets, uint64 expiry)
        external
    {
        if (agent == address(0)) revert ZeroAddress();
        if (agent == msg.sender) revert AgentIsOwner();
        if (maxPerTx == 0 || dailyCap == 0) revert ZeroCap();
        // casting to uint64 is safe: block.timestamp fits in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        if (expiry <= nowTs) revert ExpiryInPast(expiry, nowTs);

        AgentPolicy storage policy = policies[msg.sender][agent];
        if (policy.maxPerTx == 0) {
            // Brand-new agent: start with a full bucket.
            policy.bucketTokens = dailyCap;
            policy.lastRefill = nowTs;
        } else {
            // Existing agent: settle refill under the old cap first.
            uint256 settled = _updateBucket(policy, nowTs);
            if (dailyCap < policy.dailyCap) {
                // Saturating reduction: spent-equivalent (oldCap - settled)
                // counts against the new cap.
                uint256 spentEquivalent = policy.dailyCap - settled;
                policy.bucketTokens = dailyCap > spentEquivalent ? dailyCap - spentEquivalent : 0;
            }
        }
        policy.maxPerTx = maxPerTx;
        policy.dailyCap = dailyCap;
        policy.expiry = expiry;
        policy.active = true;

        for (uint256 i = 0; i < targets.length; ++i) {
            if (targets[i] == address(0)) revert ZeroAddress();
            allowedTargets[msg.sender][agent][targets[i]] = true;
            emit TargetAllowanceChanged(msg.sender, agent, targets[i], true);
        }
        emit AgentRegistered(msg.sender, agent, maxPerTx, dailyCap, expiry);
    }

    /// @notice Allow or disallow one recipient for one of the caller's agents.
    function setTargetAllowed(address agent, address target, bool allowed) external {
        if (target == address(0)) revert ZeroAddress();
        allowedTargets[msg.sender][agent][target] = allowed;
        emit TargetAllowanceChanged(msg.sender, agent, target, allowed);
    }

    /// @notice Instantly disable one agent. Its policy is kept for audit
    ///         visibility but `agentPay` will revert until re-registered.
    function revokeAgent(address agent) external {
        policies[msg.sender][agent].active = false;
        emit AgentRevoked(msg.sender, agent);
    }

    /// @notice Kill-switch: freeze every agent of the caller immediately.
    /// @dev Does not affect `withdraw`; the owner can always recover funds.
    function emergencyPause() external {
        paused[msg.sender] = true;
        emit Paused(msg.sender);
    }

    /// @notice Lift the caller's kill-switch.
    function unpause() external {
        paused[msg.sender] = false;
        emit Unpaused(msg.sender);
    }

    // ------------------------------------------------------------------
    // Agent payments
    // ------------------------------------------------------------------

    /// @notice Pay `amount` of `owner`'s balance to `target`, if the caller's
    ///         policy for that owner allows it.
    /// @dev Caller is the agent. Checks run in `PolicyViolation` order; any
    ///      violation reverts with a descriptive custom error and no state
    ///      changes. On success the bucket and the owner's balance are
    ///      debited before the token transfer (CEI), and the whole call is
    ///      non-reentrant.
    function agentPay(address owner, address target, uint256 amount) external nonReentrant {
        AgentPolicy storage policy = policies[owner][msg.sender];
        // casting to uint64 is safe: block.timestamp fits in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);

        // --- Checks ---
        if (paused[owner]) revert OwnerPaused(owner);
        if (!policy.active) revert AgentNotActive(owner, msg.sender);
        if (nowTs > policy.expiry) revert SessionExpired(policy.expiry, nowTs);
        if (amount == 0) revert ZeroAmount();
        if (target == address(0)) revert ZeroAddress();
        if (amount > policy.maxPerTx) revert ExceedsPerTxCap(amount, policy.maxPerTx);
        if (!allowedTargets[owner][msg.sender][target]) revert TargetNotAllowed(target);

        uint256 available = _updateBucket(policy, nowTs);
        if (amount > available) revert ExceedsDailyCap(amount, available);

        uint256 bal = balances[owner];
        if (amount > bal) revert InsufficientBalance(bal, amount);

        // --- Effects ---
        policy.bucketTokens = available - amount;
        balances[owner] = bal - amount;

        // --- Interaction ---
        token.safeTransfer(target, amount);

        emit AgentPaid(owner, msg.sender, target, amount, policy.bucketTokens);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Pre-flight the exact checks `agentPay` would run, without
    ///         changing state. Returns the first violation found, in the
    ///         same order `agentPay` evaluates them. Bucket availability
    ///         mirrors the token-bucket maths in `agentPay`.
    function checkPolicy(address owner, address agent, address target, uint256 amount)
        external
        view
        returns (bool ok, PolicyViolation violation)
    {
        AgentPolicy storage policy = policies[owner][agent];
        // casting to uint64 is safe: block.timestamp fits in uint64 until year 2554
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);

        if (paused[owner]) return (false, PolicyViolation.OwnerPaused);
        if (!policy.active) return (false, PolicyViolation.AgentNotActive);
        if (nowTs > policy.expiry) return (false, PolicyViolation.SessionExpired);
        if (amount == 0) return (false, PolicyViolation.ZeroAmount);
        if (target == address(0)) return (false, PolicyViolation.ZeroTarget);
        if (amount > policy.maxPerTx) return (false, PolicyViolation.ExceedsPerTxCap);
        if (!allowedTargets[owner][agent][target]) return (false, PolicyViolation.TargetNotAllowed);

        uint256 available = _available(policy, nowTs);
        if (amount > available) return (false, PolicyViolation.ExceedsDailyCap);
        if (amount > balances[owner]) return (false, PolicyViolation.InsufficientBalance);
        return (true, PolicyViolation.None);
    }

    /// @notice How much `agent` can spend for `owner` right now: the token
    ///         bucket's available tokens, including refill accrued to date.
    function remainingDailyAllowance(address owner, address agent) external view returns (uint256) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return _available(policies[owner][agent], uint64(block.timestamp));
    }

    /// @notice Full policy snapshot for a (owner, agent) pair. `bucketTokens`
    ///         is the stored value at `lastRefill`; use
    ///         `remainingDailyAllowance` for the live available amount.
    function getPolicy(address owner, address agent) external view returns (AgentPolicy memory) {
        return policies[owner][agent];
    }
}
