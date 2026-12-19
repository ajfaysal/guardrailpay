// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";

/// @title AgentPolicyVault
/// @notice Non-custodial vault that lets an owner fund AI agents under strict,
///         onchain-enforced spending policies.
/// @dev Design summary:
///      - Owners deposit USDG and keep a per-owner balance inside the vault.
///        Deposits credit the *received* amount (balance-delta accounting),
///        so fee-on-transfer tokens cannot desync the ledger.
///      - An owner registers agent addresses (session keys) with a policy:
///        a per-transaction cap, a rolling velocity cap enforced by a token
///        bucket (capacity = daily cap, refill = daily cap per 24h), a
///        target allowlist, and a session expiry.
///      - Limit *increases* (higher caps, longer live sessions, new targets)
///        are timelocked; decreases, removals, pauses and revocations apply
///        instantly. Revoking an agent bumps its allowlist epoch, so a
///        re-registered agent never inherits stale targets, and bumps its
///        signature nonce, invalidating outstanding signed intents.
///      - An optional per-owner guardian can pause (only pause) the owner's
///        agents — a watchtower kill-switch that can never move funds.
///      - Agents pay either directly (`agentPay`, caller is the agent) or by
///        EIP-712 signed payment intent (`agentPayWithSignature`, any
///        relayer may submit; EOA and ERC-1271 contract signers supported).
///        Both paths run identical policy checks.
///      - Violations revert with descriptive custom errors; `checkPolicy`
///        exposes the same checks as a view for pre-flight. Neither pause
///        nor revoke can trap funds: `withdraw` always works for the owner.
///      - No admin, no upgrade path, no cross-owner access. The token
///        address is immutable. All fund-moving entry points are
///        `nonReentrant` and follow checks-effects-interactions.
contract AgentPolicyVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // EIP-712 domain (implemented locally so the Cancun build pulls in no
    // post-Cancun library code; separator and `eip712Domain()` semantics
    // match the standard implementation, including fork rebuilds).
    bytes32 private constant _EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    string private _eip712Name;
    string private _eip712Version;
    bytes32 private immutable _domainSeparator;
    uint256 private immutable _domainChainId;

    /// @notice Token-bucket refill period: the bucket refills by `dailyCap`
    ///         over this many seconds (24 hours), continuously.
    uint64 public constant WINDOW = 1 days;

    /// @notice Delay before a scheduled limit increase takes effect.
    uint64 public constant INCREASE_DELAY = 1 days;

    /// @notice Maximum targets accepted in one `registerAgent` call.
    uint256 public constant MAX_TARGETS_PER_CALL = 64;

    /// @notice EIP-712 typehash for signed payment intents.
    bytes32 public constant PAYMENT_INTENT_TYPEHASH =
        keccak256("PaymentIntent(address owner,address agent,address target,uint256 amount,uint256 nonce,uint256 deadline)");

    /// @notice The ERC-20 this vault custodies (USDG in production, a mock on testnet).
    IERC20 public immutable token;

    /// @notice Spendable balance per owner, in token base units.
    mapping(address owner => uint256) public balances;

    /// @notice Per-owner kill-switch. While true, that owner's agents cannot pay.
    mapping(address owner => bool) public paused;

    /// @notice Optional per-owner guardian: may pause the owner's agents,
    ///         and nothing else. Zero address means no guardian.
    mapping(address owner => address) public guardians;

    struct AgentPolicy {
        uint256 maxPerTx; // hard cap on a single payment
        uint256 dailyCap; // token-bucket capacity: max burst + refill budget per 24h
        uint256 bucketTokens; // tokens available at `lastRefill` (never exceeds dailyCap)
        uint256 nonce; // next expected nonce for signed payment intents
        uint64 lastRefill; // timestamp of the last bucket update
        uint64 expiry; // session valid while block.timestamp <= expiry
        bool active; // false after revokeAgent; re-registering reactivates
    }

    /// @notice Spending policy per (owner, agent) pair.
    mapping(address owner => mapping(address agent => AgentPolicy)) public policies;

    /// @notice Allowlist epoch per (owner, agent). Incremented on revoke, so
    ///         allowlist entries from before a revocation become unreachable.
    mapping(address owner => mapping(address agent => uint256)) public agentEpoch;

    /// @notice Target allowlist per (owner, agent, epoch, target).
    mapping(address owner => mapping(address agent => mapping(uint256 epoch => mapping(address target => bool))))
        public allowedTargets;

    struct PendingIncrease {
        uint256 maxPerTx; // requested per-tx cap (applied as max(current, requested))
        uint256 dailyCap; // requested daily cap (applied as max(current, requested))
        uint64 expiry; // requested expiry (applied as max(current, requested))
        uint64 effectiveAt; // earliest execution time
        bool exists;
    }

    /// @notice Scheduled limit increases per (owner, agent).
    mapping(address owner => mapping(address agent => PendingIncrease)) public pendingIncreases;

    struct PendingTarget {
        uint64 effectiveAt; // earliest activation time; 0 means none scheduled
        uint256 epoch; // epoch the schedule belongs to; stale after a revoke
    }

    /// @notice Scheduled target additions per (owner, agent, target).
    mapping(address owner => mapping(address agent => mapping(address target => PendingTarget))) public pendingTargets;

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
    event AgentRevoked(address indexed owner, address indexed agent, uint256 newEpoch);
    event TargetAllowanceChanged(address indexed owner, address indexed agent, address indexed target, bool allowed);
    event TargetIncreaseScheduled(
        address indexed owner, address indexed agent, address indexed target, uint64 effectiveAt
    );
    event IncreaseScheduled(
        address indexed owner, address indexed agent, uint256 maxPerTx, uint256 dailyCap, uint64 expiry, uint64 effectiveAt
    );
    event IncreaseExecuted(
        address indexed owner, address indexed agent, uint256 maxPerTx, uint256 dailyCap, uint64 expiry
    );
    event IncreaseCancelled(address indexed owner, address indexed agent);
    event GuardianSet(address indexed owner, address indexed guardian);
    event GuardianPaused(address indexed owner, address indexed guardian);
    event Paused(address indexed owner);
    event Unpaused(address indexed owner);
    event NonceCancelled(address indexed owner, address indexed agent, uint256 newNonce);
    event AgentPaid(
        address indexed owner, address indexed agent, address indexed target, uint256 amount, uint256 bucketRemaining
    );

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------

    error ZeroAmount();
    error ZeroReceived();
    error ZeroAddress();
    error AgentIsOwner();
    error ZeroCap();
    error ExpiryInPast(uint64 expiry, uint64 currentTime);
    error TimestampOverflow();
    error TooManyTargets(uint256 provided, uint256 maxAllowed);
    error InsufficientBalance(uint256 available, uint256 required);
    error OwnerPaused(address owner);
    error AgentNotActive(address owner, address agent);
    error SessionExpired(uint64 expiry, uint64 currentTime);
    error ExceedsPerTxCap(uint256 amount, uint256 cap);
    error ExceedsDailyCap(uint256 amount, uint256 remaining);
    error TargetNotAllowed(address target);
    error TargetIsVault();
    error NotGuardian(address owner, address caller);
    error NotAuthorized();
    error NoPendingIncrease(address owner, address agent);
    error IncreaseNotReady(uint64 effectiveAt, uint64 currentTime);
    error NoPendingTarget(address owner, address agent, address target);
    error TargetNotReady(uint64 effectiveAt, uint64 currentTime);
    error InvalidSignature();
    error InvalidNonce(uint256 expected, uint256 provided);
    error SignatureExpired(uint256 deadline, uint256 currentTime);

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        _eip712Name = "GuardRailPay";
        _eip712Version = "1";
        _domainChainId = block.chainid;
        _domainSeparator = _buildDomainSeparator();
    }

    function _buildDomainSeparator() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                _EIP712_DOMAIN_TYPEHASH,
                keccak256(bytes(_eip712Name)),
                keccak256(bytes(_eip712Version)),
                block.chainid,
                address(this)
            )
        );
    }

    /// @dev Cached separator, rebuilt if the chain id changes (fork safety).
    function _domainSeparatorV4() internal view returns (bytes32) {
        return block.chainid == _domainChainId ? _domainSeparator : _buildDomainSeparator();
    }

    function _hashTypedDataV4(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", _domainSeparatorV4(), structHash));
    }

    /// @notice EIP-712 domain fields (ERC-5267), for signers and tooling.
    function eip712Domain()
        public
        view
        returns (
            bytes1 fields,
            string memory name,
            string memory version,
            uint256 chainId,
            address verifyingContract,
            bytes32 salt,
            uint256[] memory extensions
        )
    {
        return (hex"0f", _eip712Name, _eip712Version, block.chainid, address(this), bytes32(0), new uint256[](0));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /// @dev Current time as uint64, reverting instead of truncating if the
    ///      chain timestamp ever exceeds the uint64 range.
    function _now64() internal view returns (uint64) {
        if (block.timestamp > type(uint64).max) revert TimestampOverflow();
        // casting is safe: range-checked on the line above
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp);
    }

    /// @dev `nowTs + INCREASE_DELAY`, reverting instead of overflowing.
    function _effectiveAt(uint64 nowTs) internal pure returns (uint64) {
        if (nowTs > type(uint64).max - INCREASE_DELAY) revert TimestampOverflow();
        return nowTs + INCREASE_DELAY;
    }

    /// @dev Tokens available right now: stored tokens plus refill accrued
    ///      since `lastRefill` at `dailyCap / WINDOW` per second, capped at
    ///      `dailyCap`. Refill floors, so rounding always favours the vault.
    ///      Spend over any interval of length T is bounded by `dailyCap +
    ///      dailyCap * T / WINDOW`; there is no fixed boundary to straddle.
    /// @dev F5: refill floors at each settlement, so sub-unit accrual is lost rather than rounded up.
    function _available(AgentPolicy storage policy, uint64 nowTs) internal view returns (uint256) {
        uint256 cap = policy.dailyCap;
        if (cap == 0) return 0;
        uint256 tokens = policy.bucketTokens;
        if (tokens >= cap) return cap;
        uint64 elapsed = nowTs - policy.lastRefill;
        // slither-disable-next-line incorrect-equality
        if (elapsed == 0) return tokens;
        uint256 refill = elapsed >= WINDOW ? cap : _refill(cap, elapsed);
        uint256 headroom = cap - tokens;
        return tokens + (refill > headroom ? headroom : refill);
    }

    /// @dev Exact `floor(cap * elapsed / WINDOW)` for `elapsed < WINDOW`,
    ///      computed by decomposition (`cap = whole * WINDOW + rem`) so no
    ///      intermediate can overflow for any cap: `whole * elapsed < cap`
    ///      and `rem * elapsed < WINDOW * WINDOW`. Equivalent to a 512-bit
    ///      mulDiv for this bounded elapsed range, without pulling in
    ///      library code that targets newer EVM versions than Cancun.
    function _refill(uint256 cap, uint64 elapsed) internal pure returns (uint256) {
        uint256 whole = cap / WINDOW;
        uint256 rem = cap % WINDOW;
        return whole * elapsed + (rem * elapsed) / WINDOW;
    }

    /// @dev Settle the bucket to `nowTs` (apply accrued refill, clamp to
    ///      capacity) and return the available tokens.
    function _updateBucket(AgentPolicy storage policy, uint64 nowTs) internal returns (uint256 available) {
        available = _available(policy, nowTs);
        policy.bucketTokens = available;
        policy.lastRefill = nowTs;
    }

    /// @dev Settle the bucket under the current cap, then apply a daily-cap
    ///      change. Decreases preserve saturating-remaining behaviour: the
    ///      spent-equivalent (oldCap - settled) counts against the new cap,
    ///      flooring at zero. Increases leave settled tokens untouched; only
    ///      capacity and the future refill rate grow. Refill is never
    ///      recomputed retroactively at a new rate.
    function _applyDailyCap(AgentPolicy storage policy, uint256 newDailyCap, uint64 nowTs) internal {
        uint256 settled = _updateBucket(policy, nowTs);
        if (newDailyCap < policy.dailyCap) {
            uint256 spentEquivalent = policy.dailyCap - settled;
            policy.bucketTokens = newDailyCap > spentEquivalent ? newDailyCap - spentEquivalent : 0;
        }
        policy.dailyCap = newDailyCap;
    }

    function _isTargetAllowed(address owner, address agent, address target) internal view returns (bool) {
        return allowedTargets[owner][agent][agentEpoch[owner][agent]][target];
    }

    // ------------------------------------------------------------------
    // Owner funding
    // ------------------------------------------------------------------

    /// @notice Deposit `amount` of the vault token into the caller's balance.
    /// @dev Credits the amount actually received (balance-delta accounting),
    ///      so fee-on-transfer tokens credit net of their fee and the ledger
    ///      always matches the vault's holdings. Caller must have approved
    ///      the vault for at least `amount`.
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - balanceBefore;
        // slither-disable-next-line incorrect-equality
        if (received == 0) revert ZeroReceived();
        balances[msg.sender] += received;
        emit Deposited(msg.sender, received, balances[msg.sender]);
    }

    /// @notice Withdraw `amount` from the caller's balance back to the caller.
    /// @dev Always available to the owner, including while paused or after
    ///      revoking every agent: owner funds can never be trapped. With a
    ///      fee-on-transfer token the caller receives `amount` net of the
    ///      token's fee; the ledger is debited the full `amount`, matching
    ///      the vault's holdings decrease.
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
    /// @dev A brand-new agent (never registered for this owner) starts
    ///      immediately with a full bucket and its listed targets allowed.
    ///      For an existing agent, decreases (lower caps, shorter expiry)
    ///      apply instantly, while increases — higher caps, a longer *live*
    ///      session, new targets — are scheduled and take effect only after
    ///      `INCREASE_DELAY` via `executePendingIncrease` /
    ///      `activateTarget`. Reviving an expired or revoked agent applies
    ///      instantly at no more than its previous caps; any excess is
    ///      scheduled. Targets are written into the agent's current
    ///      allowlist epoch; revocation bumps the epoch, so stale targets
    ///      from before a revocation can never be inherited.
    /// @param agent The agent/session-key address allowed to pay.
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
        if (targets.length > MAX_TARGETS_PER_CALL) revert TooManyTargets(targets.length, MAX_TARGETS_PER_CALL);
        uint64 nowTs = _now64();
        if (expiry <= nowTs) revert ExpiryInPast(expiry, nowTs);
        for (uint256 i = 0; i < targets.length; ++i) {
            if (targets[i] == address(0)) revert ZeroAddress();
            if (targets[i] == address(this)) revert TargetIsVault();
        }

        AgentPolicy storage policy = policies[msg.sender][agent];
        uint256 epoch = agentEpoch[msg.sender][agent];

        if (policy.maxPerTx == 0) {
            // Brand-new agent: full bucket, listed targets allowed at once.
            policy.maxPerTx = maxPerTx;
            policy.dailyCap = dailyCap;
            policy.bucketTokens = dailyCap;
            policy.lastRefill = nowTs;
            policy.expiry = expiry;
            policy.active = true;
            for (uint256 i = 0; i < targets.length; ++i) {
                allowedTargets[msg.sender][agent][epoch][targets[i]] = true;
                emit TargetAllowanceChanged(msg.sender, agent, targets[i], true);
            }
        } else {
            _updateExistingAgent(policy, agent, maxPerTx, dailyCap, expiry, nowTs);
            _scheduleTargets(agent, epoch, targets, nowTs);
        }
        emit AgentRegistered(msg.sender, agent, policy.maxPerTx, policy.dailyCap, policy.expiry);
    }

    /// @dev Existing-agent update: settle the bucket, schedule any increase,
    ///      apply decreases and expiry shortening/revival instantly.
    function _updateExistingAgent(
        AgentPolicy storage policy,
        address agent,
        uint256 maxPerTx,
        uint256 dailyCap,
        uint64 expiry,
        uint64 nowTs
    ) internal {
        _updateBucket(policy, nowTs);

        bool capIncrease = maxPerTx > policy.maxPerTx || dailyCap > policy.dailyCap;
        bool expiryIncrease = expiry > policy.expiry && policy.expiry > nowTs;
        if (capIncrease || expiryIncrease) {
            uint64 effectiveAt = _effectiveAt(nowTs);
            pendingIncreases[msg.sender][agent] = PendingIncrease({
                maxPerTx: maxPerTx, dailyCap: dailyCap, expiry: expiry, effectiveAt: effectiveAt, exists: true
            });
            emit IncreaseScheduled(msg.sender, agent, maxPerTx, dailyCap, expiry, effectiveAt);
        } else if (pendingIncreases[msg.sender][agent].exists) {
            // A non-increase update supersedes any stale scheduled increase:
            // executing it later must never resurrect caps the owner has
            // since lowered or kept.
            delete pendingIncreases[msg.sender][agent];
            emit IncreaseCancelled(msg.sender, agent);
        }

        if (maxPerTx < policy.maxPerTx) policy.maxPerTx = maxPerTx;
        if (dailyCap < policy.dailyCap) _applyDailyCap(policy, dailyCap, nowTs);
        if (expiry <= policy.expiry || policy.expiry <= nowTs) policy.expiry = expiry;
        policy.active = true;
    }

    /// @dev Schedule not-yet-allowed targets for timelocked activation.
    ///      Callers validate targets first (non-zero, never this vault), so a
    ///      pending target can never be the vault itself.
    function _scheduleTargets(address agent, uint256 epoch, address[] calldata targets, uint64 nowTs) internal {
        for (uint256 i = 0; i < targets.length; ++i) {
            address target = targets[i];
            if (!allowedTargets[msg.sender][agent][epoch][target]) {
                uint64 effectiveAt = _effectiveAt(nowTs);
                pendingTargets[msg.sender][agent][target] = PendingTarget({effectiveAt: effectiveAt, epoch: epoch});
                emit TargetIncreaseScheduled(msg.sender, agent, target, effectiveAt);
            }
        }
    }

    /// @notice Execute a scheduled limit increase after its delay.
    /// @dev Permissionless: anyone may execute once the delay has passed;
    ///      execution only ever raises limits to the scheduled values
    ///      (per-field max with current), and the owner can cancel any time
    ///      before execution. The bucket is settled under the old cap first.
    function executePendingIncrease(address owner, address agent) external {
        PendingIncrease storage pending = pendingIncreases[owner][agent];
        if (!pending.exists) revert NoPendingIncrease(owner, agent);
        uint64 nowTs = _now64();
        if (nowTs < pending.effectiveAt) revert IncreaseNotReady(pending.effectiveAt, nowTs);

        AgentPolicy storage policy = policies[owner][agent];
        if (pending.maxPerTx > policy.maxPerTx) policy.maxPerTx = pending.maxPerTx;
        if (pending.dailyCap > policy.dailyCap) _applyDailyCap(policy, pending.dailyCap, nowTs);
        if (pending.expiry > policy.expiry) policy.expiry = pending.expiry;

        uint256 newMaxPerTx = policy.maxPerTx;
        uint256 newDailyCap = policy.dailyCap;
        uint64 newExpiry = policy.expiry;
        delete pendingIncreases[owner][agent];
        emit IncreaseExecuted(owner, agent, newMaxPerTx, newDailyCap, newExpiry);
    }

    /// @notice Cancel the caller's scheduled limit increase for `agent`.
    function cancelPendingIncrease(address agent) external {
        if (!pendingIncreases[msg.sender][agent].exists) revert NoPendingIncrease(msg.sender, agent);
        delete pendingIncreases[msg.sender][agent];
        emit IncreaseCancelled(msg.sender, agent);
    }

    /// @notice Allow or disallow one recipient for one of the caller's agents.
    /// @dev The agent must be registered. Allowing a new target is an
    ///      increase: it is scheduled and becomes effective after
    ///      `INCREASE_DELAY` via `activateTarget`. Disallowing applies
    ///      instantly and also cancels any scheduled addition.
    /// @dev F6: disallowing a target deletes its pending activation, so a removed target cannot later activate.
    function setTargetAllowed(address agent, address target, bool allowed) external {
        if (target == address(0)) revert ZeroAddress();
        if (target == address(this)) revert TargetIsVault();
        // slither-disable-next-line incorrect-equality
        if (policies[msg.sender][agent].maxPerTx == 0) revert AgentNotActive(msg.sender, agent);
        uint256 epoch = agentEpoch[msg.sender][agent];
        if (allowed) {
            if (!allowedTargets[msg.sender][agent][epoch][target]) {
                uint64 effectiveAt = _effectiveAt(_now64());
                pendingTargets[msg.sender][agent][target] = PendingTarget({effectiveAt: effectiveAt, epoch: epoch});
                emit TargetIncreaseScheduled(msg.sender, agent, target, effectiveAt);
            }
        } else {
            allowedTargets[msg.sender][agent][epoch][target] = false;
            delete pendingTargets[msg.sender][agent][target];
            emit TargetAllowanceChanged(msg.sender, agent, target, false);
        }
    }

    /// @notice Activate a scheduled target addition after its delay.
    /// @dev Permissionless. Schedules from before a revocation carry a stale
    ///      epoch and can never activate.
    function activateTarget(address owner, address agent, address target) external {
        if (target == address(this)) revert TargetIsVault();
        PendingTarget storage pending = pendingTargets[owner][agent][target];
        if (pending.effectiveAt == 0 || pending.epoch != agentEpoch[owner][agent]) {
            revert NoPendingTarget(owner, agent, target);
        }
        uint64 nowTs = _now64();
        if (nowTs < pending.effectiveAt) revert TargetNotReady(pending.effectiveAt, nowTs);
        allowedTargets[owner][agent][pending.epoch][target] = true;
        delete pendingTargets[owner][agent][target];
        emit TargetAllowanceChanged(owner, agent, target, true);
    }

    /// @notice Instantly disable one agent: bumps its allowlist epoch (stale
    ///         targets become unreachable), bumps its signature nonce
    ///         (outstanding signed intents die), and clears any scheduled
    ///         increase. Policy data is kept for audit visibility;
    ///         re-registering reactivates under the new epoch.
    function revokeAgent(address agent) external {
        AgentPolicy storage policy = policies[msg.sender][agent];
        policy.active = false;
        policy.nonce += 1;
        uint256 newEpoch = agentEpoch[msg.sender][agent] + 1;
        agentEpoch[msg.sender][agent] = newEpoch;
        delete pendingIncreases[msg.sender][agent];
        emit AgentRevoked(msg.sender, agent, newEpoch);
    }

    // ------------------------------------------------------------------
    // Kill-switches and guardian
    // ------------------------------------------------------------------

    /// @notice Kill-switch: freeze every agent of the caller immediately.
    /// @dev Does not affect `withdraw`; the owner can always recover funds.
    function emergencyPause() external {
        paused[msg.sender] = true;
        emit Paused(msg.sender);
    }

    /// @notice Lift the caller's kill-switch. Only the owner can unpause;
    ///         a guardian pause can only be lifted by the owner.
    function unpause() external {
        paused[msg.sender] = false;
        emit Unpaused(msg.sender);
    }

    /// @notice Set, replace, or remove (zero address) the caller's guardian.
    /// @dev A guardian can only pause the owner's agents (`guardianPause`).
    ///      It cannot unpause, withdraw, register agents, or change policy.
    function setGuardian(address guardian) external {
        guardians[msg.sender] = guardian;
        emit GuardianSet(msg.sender, guardian);
    }

    /// @notice Pause `owner`'s agents. Callable only by the owner's guardian.
    function guardianPause(address owner) external {
        if (guardians[owner] != msg.sender) revert NotGuardian(owner, msg.sender);
        paused[owner] = true;
        emit GuardianPaused(owner, msg.sender);
    }

    // ------------------------------------------------------------------
    // Agent payments
    // ------------------------------------------------------------------

    /// @notice Pay `amount` of `owner`'s balance to `target`, if the caller's
    ///         policy for that owner allows it.
    /// @dev Caller is the agent. See `_pay` for the check sequence.
    function agentPay(address owner, address target, uint256 amount) external nonReentrant {
        _pay(owner, msg.sender, target, amount);
    }

    /// @notice Pay via an EIP-712 signed payment intent. The agent signs
    ///         `PaymentIntent(owner, agent, target, amount, nonce, deadline)`
    ///         under this vault's EIP-712 domain (bound to the deployment
    ///         chain and this contract); any relayer may submit it. Both EOA
    ///         signatures and ERC-1271 contract signers are accepted. All
    ///         policy checks apply identically to `agentPay`.
    function agentPayWithSignature(
        address owner,
        address agent,
        address target,
        uint256 amount,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external nonReentrant {
        if (block.timestamp > deadline) revert SignatureExpired(deadline, block.timestamp);
        AgentPolicy storage policy = policies[owner][agent];
        if (nonce != policy.nonce) revert InvalidNonce(policy.nonce, nonce);
        bytes32 digest = hashPaymentIntent(owner, agent, target, amount, nonce, deadline);
        if (!_isValidSignatureNow(agent, digest, signature)) revert InvalidSignature();

        policy.nonce = nonce + 1;
        _pay(owner, agent, target, amount);
    }

    /// @dev Signature validation for address signers: ECDSA recovery for
    ///      EOAs, ERC-1271 `isValidSignature` staticcall for contract
    ///      signers. Implemented locally (instead of a library checker) so
    ///      the Cancun build pulls in no post-Cancun library code; semantics
    ///      match the standard address-signer checker exactly.
    function _isValidSignatureNow(address signer, bytes32 hash, bytes calldata signature)
        internal
        view
        returns (bool)
    {
        if (signer.code.length == 0) {
            (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(hash, signature);
            return err == ECDSA.RecoverError.NoError && recovered == signer;
        }
        try IERC1271(signer).isValidSignature(hash, signature) returns (bytes4 magic) {
            return magic == IERC1271.isValidSignature.selector;
        } catch {
            return false;
        }
    }

    /// @notice Invalidate all outstanding signed intents for an agent by
    ///         bumping its nonce. Callable by the owner or the agent.
    function cancelNonce(address owner, address agent) external {
        if (msg.sender != owner && msg.sender != agent) revert NotAuthorized();
        uint256 newNonce = policies[owner][agent].nonce + 1;
        policies[owner][agent].nonce = newNonce;
        emit NonceCancelled(owner, agent, newNonce);
    }

    /// @notice EIP-712 digest of a payment intent, for signers and relayers.
    function hashPaymentIntent(
        address owner,
        address agent,
        address target,
        uint256 amount,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(PAYMENT_INTENT_TYPEHASH, owner, agent, target, amount, nonce, deadline))
        );
    }

    /// @dev Shared payment path. Checks run in `PolicyViolation` order; any
    ///      violation reverts with a descriptive custom error and no state
    ///      changes. On success the bucket and the owner's balance are
    ///      debited before the token transfer (CEI).
    function _pay(address owner, address agent, address target, uint256 amount) internal {
        AgentPolicy storage policy = policies[owner][agent];
        uint64 nowTs = _now64();

        // --- Checks ---
        if (paused[owner]) revert OwnerPaused(owner);
        if (!policy.active) revert AgentNotActive(owner, agent);
        if (nowTs > policy.expiry) revert SessionExpired(policy.expiry, nowTs);
        if (amount == 0) revert ZeroAmount();
        if (target == address(0)) revert ZeroAddress();
        if (amount > policy.maxPerTx) revert ExceedsPerTxCap(amount, policy.maxPerTx);
        if (!_isTargetAllowed(owner, agent, target)) revert TargetNotAllowed(target);

        uint256 available = _updateBucket(policy, nowTs);
        if (amount > available) revert ExceedsDailyCap(amount, available);

        uint256 bal = balances[owner];
        if (amount > bal) revert InsufficientBalance(bal, amount);

        // --- Effects ---
        policy.bucketTokens = available - amount;
        balances[owner] = bal - amount;

        // --- Interaction ---
        token.safeTransfer(target, amount);

        emit AgentPaid(owner, agent, target, amount, policy.bucketTokens);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Pre-flight the exact policy checks a payment would run,
    ///         without changing state. Returns the first violation found,
    ///         in the same order `_pay` evaluates them. Bucket availability
    ///         mirrors the token-bucket maths. Signature, nonce and deadline
    ///         validity are checked only in `agentPayWithSignature`.
    function checkPolicy(address owner, address agent, address target, uint256 amount)
        external
        view
        returns (bool ok, PolicyViolation violation)
    {
        AgentPolicy storage policy = policies[owner][agent];
        uint64 nowTs = _now64();

        if (paused[owner]) return (false, PolicyViolation.OwnerPaused);
        if (!policy.active) return (false, PolicyViolation.AgentNotActive);
        if (nowTs > policy.expiry) return (false, PolicyViolation.SessionExpired);
        if (amount == 0) return (false, PolicyViolation.ZeroAmount);
        if (target == address(0)) return (false, PolicyViolation.ZeroTarget);
        if (amount > policy.maxPerTx) return (false, PolicyViolation.ExceedsPerTxCap);
        if (!_isTargetAllowed(owner, agent, target)) return (false, PolicyViolation.TargetNotAllowed);

        uint256 available = _available(policy, nowTs);
        if (amount > available) return (false, PolicyViolation.ExceedsDailyCap);
        if (amount > balances[owner]) return (false, PolicyViolation.InsufficientBalance);
        return (true, PolicyViolation.None);
    }

    /// @notice How much `agent` can spend for `owner` right now: the token
    ///         bucket's available tokens, including refill accrued to date.
    function remainingDailyAllowance(address owner, address agent) external view returns (uint256) {
        return _available(policies[owner][agent], _now64());
    }

    /// @notice Whether `target` is currently allowlisted for the agent
    ///         (current epoch; scheduled-but-not-activated targets are not).
    function isTargetAllowed(address owner, address agent, address target) external view returns (bool) {
        return _isTargetAllowed(owner, agent, target);
    }

    /// @notice Full policy snapshot for a (owner, agent) pair. `bucketTokens`
    ///         is the stored value at `lastRefill`; use
    ///         `remainingDailyAllowance` for the live available amount.
    function getPolicy(address owner, address agent) external view returns (AgentPolicy memory) {
        return policies[owner][agent];
    }
}
