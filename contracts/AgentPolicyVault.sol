// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title AgentPolicyVault
/// @notice Non-custodial vault that lets an owner fund AI agents under strict,
///         onchain-enforced spending policies.
/// @dev Design summary:
///      - Owners deposit USDG and keep a per-owner balance inside the vault.
///      - An owner registers agent addresses (session keys) with a policy:
///        a per-transaction cap, a daily cap over an anchored 24h window,
///        a target allowlist, and a session expiry.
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

    /// @notice Length of the daily-cap window: 24 hours, anchored at the
    ///         first spend after the previous window lapses.
    uint64 public constant WINDOW = 1 days;

    /// @notice The ERC-20 this vault custodies (USDG in production, a mock on testnet).
    IERC20 public immutable token;

    /// @notice Spendable balance per owner, in token base units.
    mapping(address owner => uint256) public balances;

    /// @notice Per-owner kill-switch. While true, that owner's agents cannot pay.
    mapping(address owner => bool) public paused;

    struct AgentPolicy {
        uint256 maxPerTx; // hard cap on a single agentPay
        uint256 dailyCap; // hard cap on cumulative spend per 24h window
        uint256 spentInWindow; // cumulative spend inside the current window
        uint64 windowStart; // timestamp anchoring the current window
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
        address indexed owner,
        address indexed agent,
        address indexed target,
        uint256 amount,
        uint256 spentInWindow,
        uint64 windowStart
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
    /// @dev Re-registering an existing agent updates caps and expiry and
    ///      reactivates it, but deliberately preserves the current window's
    ///      spend accounting so an update can never launder a fresh daily
    ///      allowance. Each address in `targets` is marked allowed; targets
    ///      not listed keep their previous setting (use `setTargetAllowed`
    ///      to remove one).
    /// @param agent The agent/session-key address allowed to call `agentPay`.
    /// @param maxPerTx Maximum amount for a single payment. Must be > 0.
    /// @param dailyCap Maximum cumulative spend per 24h window. Must be > 0.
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
        policy.maxPerTx = maxPerTx;
        policy.dailyCap = dailyCap;
        policy.expiry = expiry;
        policy.active = true;
        // windowStart / spentInWindow intentionally preserved on update.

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
    ///      changes. On success the window accounting and the owner's
    ///      balance are debited before the token transfer (CEI), and the
    ///      whole call is non-reentrant.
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

        // Roll the 24h window forward if it has lapsed.
        if (nowTs >= policy.windowStart + WINDOW) {
            policy.windowStart = nowTs;
            policy.spentInWindow = 0;
        }
        // Saturating: the owner may lower dailyCap below spentInWindow
        // mid-window; the remainder is then zero, never an underflow.
        uint256 remaining = policy.dailyCap > policy.spentInWindow ? policy.dailyCap - policy.spentInWindow : 0;
        if (amount > remaining) revert ExceedsDailyCap(amount, remaining);

        uint256 bal = balances[owner];
        if (amount > bal) revert InsufficientBalance(bal, amount);

        // --- Effects ---
        policy.spentInWindow += amount;
        balances[owner] = bal - amount;

        // --- Interaction ---
        token.safeTransfer(target, amount);

        emit AgentPaid(owner, msg.sender, target, amount, policy.spentInWindow, policy.windowStart);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Pre-flight the exact checks `agentPay` would run, without
    ///         changing state. Returns the first violation found, in the
    ///         same order `agentPay` evaluates them.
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

        uint256 spent = nowTs >= policy.windowStart + WINDOW ? 0 : policy.spentInWindow;
        uint256 remaining = policy.dailyCap > spent ? policy.dailyCap - spent : 0;
        if (amount > remaining) return (false, PolicyViolation.ExceedsDailyCap);
        if (amount > balances[owner]) return (false, PolicyViolation.InsufficientBalance);
        return (true, PolicyViolation.None);
    }

    /// @notice How much `agent` can still spend for `owner` in the current
    ///         window, accounting for a lapsed window.
    function remainingDailyAllowance(address owner, address agent) external view returns (uint256) {
        AgentPolicy storage policy = policies[owner][agent];
        // forge-lint: disable-next-line(unsafe-typecast)
        if (uint64(block.timestamp) >= policy.windowStart + WINDOW) return policy.dailyCap;
        return policy.dailyCap > policy.spentInWindow ? policy.dailyCap - policy.spentInWindow : 0;
    }

    /// @notice Full policy snapshot for a (owner, agent) pair.
    function getPolicy(address owner, address agent) external view returns (AgentPolicy memory) {
        return policies[owner][agent];
    }
}
