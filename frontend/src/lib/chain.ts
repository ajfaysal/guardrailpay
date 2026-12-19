import {
  createPublicClient,
  defineChain,
  http,
  formatUnits,
  parseUnits,
  decodeErrorResult,
  decodeFunctionResult,
  encodeFunctionData,
  encodeAbiParameters,
  keccak256,
  type Address,
  type Hex,
} from 'viem';
import { vaultAbi, mockUsdgAbi } from './abi';

export const robinhoodTestnet = defineChain({
  id: 46630,
  name: 'Robinhood Chain Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.testnet.chain.robinhood.com'] } },
  blockExplorers: {
    default: { name: 'Robinhood Chain Testnet Explorer', url: 'https://explorer.testnet.chain.robinhood.com' },
  },
  testnet: true,
});

export const RPC_URL = 'https://rpc.testnet.chain.robinhood.com';

export const publicClient = createPublicClient({
  chain: robinhoodTestnet,
  transport: http(RPC_URL, { timeout: 10_000, retryCount: 1, retryDelay: 400 }),
});

export const VAULT: Address = '0xe3f579afe00fc3ecb5d1d86f190b22dc260335e4';
export const MOCK_USDG: Address = '0x44cf0d947b7f23e6c4e2a13919f4ba2888bb2c0b';
export const DEMO_OWNER: Address = '0xCCB4b8Bede9F677ad29efF64151A13316425C1C0';
export const DEMO_AGENT: Address = '0xc4710a39DD890eeaD928Df66038189E715ff89EA';
export const CLOUD_API: Address = '0x1111111111111111111111111111111111111111';
export const RWA_DCA: Address = '0x3333333333333333333333333333333333333333';
export const STRANGER: Address = '0x9999999999999999999999999999999999999999';
export const EXPLORER = 'https://explorer.testnet.chain.robinhood.com';
export const REPO_URL = 'https://github.com/ajfaysal/guardrailpay';
export const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

export const DECIMALS = 6;

/** USDG amount with a stable 2-decimal display (en-US forced — locale-proof). */
export function fmt(amount: bigint | undefined): string {
  if (amount === undefined) return '—';
  const n = Number(formatUnits(amount, DECIMALS));
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Integer with en-US grouping (block numbers etc.) — never locale-dependent. */
export function fmtInt(n: bigint | number | undefined): string {
  if (n === undefined) return '—';
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

/** ETH amount, 4 decimals, en-US. */
export function fmtEth(wei: bigint | undefined): string {
  if (wei === undefined) return '—';
  const n = Number(formatUnits(wei, 18));
  return n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

/** Unix-seconds timestamp → en-US date+time (locale-proof). */
export function fmtDateTime(unixSeconds: bigint | number): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function fmtDate(unixSeconds: bigint | number): string {
  return new Date(Number(unixSeconds) * 1000).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function parseUsdg(v: string): bigint {
  const cleaned = v.trim() === '' ? '0' : v.trim();
  return parseUnits(cleaned, DECIMALS);
}

export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function txUrl(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}

export function addrUrl(a: string): string {
  return `${EXPLORER}/address/${a}`;
}

/** checkPolicy violation codes, in contract enum order. */
export const VIOLATIONS = [
  'None',
  'OwnerPaused',
  'AgentNotActive',
  'SessionExpired',
  'ZeroAmount',
  'ZeroTarget',
  'ExceedsPerTxCap',
  'TargetNotAllowed',
  'ExceedsDailyCap',
  'InsufficientBalance',
] as const;

export interface DecodedError {
  name: string;
  /** Parameterized display, e.g. "ExceedsPerTxCap ($500.00 > $25.00 cap)". */
  detail: string;
  copy: string;
  raw: boolean;
}

function errorDetail(name: string, args: readonly unknown[]): string {
  const a = args as bigint[];
  switch (name) {
    case 'ExceedsPerTxCap':
      return `ExceedsPerTxCap ($${fmt(a[0])} > $${fmt(a[1])} cap)`;
    case 'ExceedsDailyCap':
      return `ExceedsDailyCap ($${fmt(a[0])} > $${fmt(a[1])} remaining)`;
    case 'InsufficientBalance':
      return `InsufficientBalance (vault $${fmt(a[0])} < $${fmt(a[1])} needed)`;
    case 'TargetNotAllowed':
      return `TargetNotAllowed (${shortAddr(String(args[0] ?? ''))})`;
    case 'OwnerPaused':
      return 'OwnerPaused (vault frozen)';
    default:
      return name;
  }
}

function decodedFrom(name: string, args: readonly unknown[]): DecodedError {
  return { name, detail: errorDetail(name, args), copy: errorCopy(name, args), raw: false };
}

function tryDecodeHex(data: unknown): DecodedError | null {
  if (typeof data !== 'string' || !data.startsWith('0x') || data.length < 10) return null;
  try {
    const decoded = decodeErrorResult({ abi: vaultAbi, data: data as Hex });
    return decodedFrom(decoded.errorName, decoded.args ?? []);
  } catch {
    return null;
  }
}

/**
 * Decode a revert from any thrown viem error. Handles every shape viem and
 * JSON-RPC transports produce: ABI-decoded `data` objects (simulateContract),
 * raw hex on `.raw` / `.data` / nested RPC `data.data`, and hex embedded in
 * messages. Raw/empty reverts (N1) fall back gracefully.
 */
export function decodeRevert(err: unknown): DecodedError {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    const node = cur as {
      data?: unknown;
      raw?: unknown;
      cause?: unknown;
      message?: string;
    };
    // 1) viem already ABI-decoded it (simulateContract / readContract paths)
    const d = node.data;
    if (d && typeof d === 'object') {
      const obj = d as { errorName?: string; args?: readonly unknown[]; data?: unknown };
      if (typeof obj.errorName === 'string' && obj.errorName) {
        return decodedFrom(obj.errorName, obj.args ?? []);
      }
      // nested JSON-RPC error payload: { data: '0x…' }
      const nested = tryDecodeHex(obj.data);
      if (nested) return nested;
    }
    // 2) raw revert hex on .raw or .data
    const fromRaw = tryDecodeHex(node.raw) ?? tryDecodeHex(d);
    if (fromRaw) return fromRaw;
    // 3) hex embedded in the message (last resort)
    if (typeof node.message === 'string') {
      const m = node.message.match(/0x[0-9a-fA-F]{8,}/);
      if (m) {
        const fromMsg = tryDecodeHex(m[0]);
        if (fromMsg) return fromMsg;
      }
    }
    cur = node.cause;
  }
  return {
    name: 'RawRevert',
    detail: 'RawRevert',
    copy: 'Blocked: the transaction reverted without a decodable reason (treated as a validation failure — no funds moved).',
    raw: true,
  };
}

function errorCopy(name: string, args: readonly unknown[]): string {
  const a = args as bigint[];
  switch (name) {
    case 'ExceedsPerTxCap':
      return `Blocked: $${fmt(a[0])} exceeds the $${fmt(a[1])} per-transaction cap.`;
    case 'ExceedsDailyCap':
      return `Blocked: only $${fmt(a[1])} of the rolling 24h allowance remains.`;
    case 'TargetNotAllowed':
      return 'Blocked: this recipient is not on the agent allowlist.';
    case 'OwnerPaused':
      return 'Blocked: the vault is frozen by the owner (kill-switch active).';
    case 'SessionExpired':
      return 'Blocked: the agent session has expired.';
    case 'AgentNotActive':
      return 'Blocked: this agent has no active policy.';
    case 'InsufficientBalance':
      return `Blocked: vault holds $${fmt(a[0])}, payment needs $${fmt(a[1])}.`;
    case 'TargetIsVault':
      return 'Blocked: the vault itself cannot be a payment target.';
    case 'InvalidSignature':
      return 'Blocked: signature validation failed for this agent.';
    case 'InvalidNonce':
      return 'Blocked: signature nonce mismatch (stale or replayed intent).';
    case 'SignatureExpired':
      return 'Blocked: the signed intent deadline has passed.';
    case 'NotGuardian':
      return 'Only the registered guardian can trigger a guardian pause.';
    case 'NotAuthorized':
      return 'Blocked: caller is not authorized for this action.';
    case 'NoPendingIncrease':
      return 'There is no pending timelocked increase for this agent.';
    case 'IncreaseNotReady':
      return 'The timelocked increase is not ready yet (24h delay).';
    case 'ZeroAmount':
      return 'Amount must be greater than zero.';
    case 'ZeroCap':
      return 'Caps must be greater than zero.';
    case 'ZeroAddress':
      return 'Address cannot be empty.';
    case 'AgentIsOwner':
      return 'The agent session key must differ from the owner wallet.';
    case 'ExpiryInPast':
      return 'Expiry must be in the future.';
    case 'TooManyTargets':
      return 'Too many allowlist targets in one call.';
    case 'NoPendingTarget':
      return 'No pending target activation exists for that target.';
    case 'TargetNotReady':
      return 'That target activation is still inside its timelock.';
    case 'SafeERC20FailedOperation':
      return 'Token transfer failed (the token rejected the operation).';
    case 'ZeroReceived':
      return 'Deposit received zero tokens (fee-on-transfer guard).';
    case 'ReentrancyGuardReentrantCall':
      return 'Blocked: re-entrant call rejected by the guard.';
    default:
      return `Transaction reverted (${name}).`;
  }
}

/** The six live onchain proof transactions from the verified testnet run. */
export const PROOF_TXS = [
  {
    step: 'Honest agent pays $10 to CloudAPI',
    hash: '0x8f361fd6bf1065b8ff57c310f7b473ad8276dbfd3dfb63db1d6ed229b44fd65c',
    outcome: 'Success — vault 990 mUSDG, 24h allowance 90 mUSDG',
    ok: true,
  },
  {
    step: 'Rogue agent attempts $500 drain',
    hash: '0x4b348e900eac63f43adf92c3bd0764284223f1a3b2c0fec420cf97cae19e786f',
    outcome: 'Reverted onchain — ExceedsPerTxCap · $0 lost',
    ok: false,
  },
  {
    step: 'Off-allowlist payment attempt',
    hash: '0x1ae9ac5d36ae2c2e95b85c2b8e8383d8e84c2a32ce9dd77231ad1566182e6267',
    outcome: 'Reverted onchain — TargetNotAllowed · $0 lost',
    ok: false,
  },
  {
    step: 'Owner hits the emergency freeze',
    hash: '0xa522621846a062badd2bed4d358b899e4988577530f7892248a0dbdf8ae1a8a4',
    outcome: 'Success — agent spending frozen instantly',
    ok: true,
  },
  {
    step: 'Valid $5 payment while frozen',
    hash: '0x48b2781ee383d576382624e47f32475f5ae1f46c969baf45a245187a70942bbe',
    outcome: 'Reverted onchain — OwnerPaused · $0 lost',
    ok: false,
  },
  {
    step: 'Owner withdraws $990 while frozen',
    hash: '0xd930295a373474d5ea2da8147bef915eb4ec3c7001f73f5a216540e06dd89aba',
    outcome: 'Success — funds can never be trapped',
    ok: true,
  },
] as const;

/* ---------------- vault state reading ---------------- */

export interface PolicyState {
  maxPerTx: bigint;
  dailyCap: bigint;
  bucketTokens: bigint;
  nonce: bigint;
  lastRefill: bigint;
  expiry: bigint;
  active: boolean;
}

export interface PendingIncreaseState {
  maxPerTx: bigint;
  dailyCap: bigint;
  expiry: bigint;
  effectiveAt: bigint;
  exists: boolean;
}

export interface VaultState {
  block?: bigint;
  vaultBalance?: bigint;
  walletBalance?: bigint;
  ownerEth?: bigint;
  agentEth?: bigint;
  paused?: boolean;
  guardian?: Address;
  policy?: PolicyState;
  pending?: PendingIncreaseState;
  remaining?: bigint;
  cloudAllowed?: boolean;
  rwaAllowed?: boolean;
}

const ZERO_ADDR = '0x0000000000000000000000000000000000000000' as Address;

/** Read the full live state for an (owner, agent) pair from Chain 46630. */
export async function readVaultState(owner: Address, agent: Address): Promise<VaultState> {
  const [block, vaultBalance, walletBalance, ownerEth, agentEth, paused, guardian, pol, pending, remaining, cloudAllowed, rwaAllowed] =
    await Promise.all([
      publicClient.getBlockNumber(),
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'balances', args: [owner] }) as Promise<bigint>,
      publicClient.readContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>,
      publicClient.getBalance({ address: owner }),
      publicClient.getBalance({ address: agent }),
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'paused', args: [owner] }) as Promise<boolean>,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'guardians', args: [owner] }) as Promise<Address>,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'policies', args: [owner, agent] }) as Promise<
        readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean]
      >,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'pendingIncreases', args: [owner, agent] }) as Promise<
        readonly [bigint, bigint, bigint, bigint, boolean]
      >,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'remainingDailyAllowance', args: [owner, agent] }) as Promise<bigint>,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'isTargetAllowed', args: [owner, agent, CLOUD_API] }) as Promise<boolean>,
      publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'isTargetAllowed', args: [owner, agent, RWA_DCA] }) as Promise<boolean>,
    ]);
  return {
    block,
    vaultBalance,
    walletBalance,
    ownerEth,
    agentEth,
    paused,
    guardian: guardian === ZERO_ADDR ? undefined : guardian,
    policy: {
      maxPerTx: pol[0],
      dailyCap: pol[1],
      bucketTokens: pol[2],
      nonce: pol[3],
      lastRefill: pol[4],
      expiry: pol[5],
      active: pol[6],
    },
    pending: { maxPerTx: pending[0], dailyCap: pending[1], expiry: pending[2], effectiveAt: pending[3], exists: pending[4] },
    remaining,
    cloudAllowed,
    rwaAllowed,
  };
}

/* ---------------- wallet: chain management ---------------- */

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
  on?: (event: string, handler: (...args: never[]) => void) => void;
  removeListener?: (event: string, handler: (...args: never[]) => void) => void;
  disconnect?: () => Promise<void> | void;
}

export interface DiscoveredWallet {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
  provider: Eip1193Provider;
}

export const CHAIN_ID_HEX = '0xb626'; // 46630

export const ADD_CHAIN_PARAMS = {
  chainId: CHAIN_ID_HEX,
  chainName: 'Robinhood Chain Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: [RPC_URL],
  blockExplorerUrls: [EXPLORER],
} as const;

export const DAPP_URL = 'https://ajfaysal.github.io/guardrailpay/';

export const MOBILE_DEEP_LINKS = [
  { name: 'MetaMask', url: 'https://metamask.app.link/dapp/ajfaysal.github.io/guardrailpay/' },
  { name: 'Coinbase Wallet', url: 'https://go.cb-w.com/dapp?cb_url=https%3A%2F%2Fajfaysal.github.io%2Fguardrailpay%2F' },
  { name: 'Trust Wallet', url: 'https://link.trustwallet.com/open_url?coin_id=60&url=https%3A%2F%2Fajfaysal.github.io%2Fguardrailpay%2F' },
  { name: 'OKX Wallet', url: 'https://www.okx.com/download?deeplink=okx%3A%2F%2Fwallet%2Fdapp%2Furl%3FdappUrl%3Dhttps%253A%252F%252Fajfaysal.github.io%252Fguardrailpay%252F' },
  { name: 'Phantom', url: 'https://phantom.app/ul/browse/https%3A%2F%2Fajfaysal.github.io%2Fguardrailpay%2F?ref=https%3A%2F%2Fajfaysal.github.io' },
  { name: 'Rainbow', url: 'https://rnbwapp.com/dapp?url=https%3A%2F%2Fajfaysal.github.io%2Fguardrailpay%2F' },
] as const;

function errorCode(err: unknown): number | undefined {
  const e = err as { code?: number; cause?: { code?: number }; data?: { code?: number } };
  return e?.code ?? e?.cause?.code ?? e?.data?.code;
}

function errorMessage(err: unknown): string {
  const e = err as { message?: string; cause?: { message?: string } };
  return `${e?.message ?? ''} ${e?.cause?.message ?? ''}`;
}

/** True when a switch failure means "chain not added yet" (4902 or nested -32603 variants). */
export function isUnrecognizedChainError(err: unknown): boolean {
  const code = errorCode(err);
  if (code === 4902) return true;
  const msg = errorMessage(err).toLowerCase();
  if (code === -32603 && /unrecognized|not.*added|unknown chain|4902/.test(msg)) return true;
  return /unrecognized chain|chain.*not.*added|add.*chain.*first|4902/.test(msg);
}

export function isUserRejection(err: unknown): boolean {
  return errorCode(err) === 4001 || /user rejected|user denied|rejected the request/i.test(errorMessage(err));
}

/**
 * Switch the wallet to Robinhood Chain Testnet, auto-adding it when the wallet
 * does not know the chain yet. Throws a user-readable Error on failure.
 */
export async function ensureRobinhoodChain(provider: Eip1193Provider): Promise<void> {
  const current = (await provider.request({ method: 'eth_chainId' })) as string;
  if (current?.toLowerCase() === CHAIN_ID_HEX) return;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: CHAIN_ID_HEX }],
    });
    return;
  } catch (err) {
    if (isUserRejection(err)) {
      throw new Error('Network switch was rejected in your wallet. Approve the switch to Robinhood Chain Testnet (46630) to continue.');
    }
    if (!isUnrecognizedChainError(err)) {
      throw new Error('Could not switch networks automatically. Add Robinhood Chain Testnet (46630) in your wallet, then reconnect.');
    }
  }
  // Chain unknown to the wallet: add it, then switch.
  try {
    await provider.request({ method: 'wallet_addEthereumChain', params: [ADD_CHAIN_PARAMS] });
  } catch (err) {
    if (isUserRejection(err)) {
      throw new Error('Adding Robinhood Chain Testnet was rejected in your wallet. Approve it to continue.');
    }
    throw new Error('Your wallet could not add Robinhood Chain Testnet automatically. Add chain 46630 manually, then reconnect.');
  }
  await provider.request({
    method: 'wallet_switchEthereumChain',
    params: [{ chainId: CHAIN_ID_HEX }],
  });
}

/* ---------------- live RPC simulation (incl. frozen state override) ---------------- */

export interface RailCheck {
  label: string;
  pass: boolean;
  detail: string;
}

export interface SimulationResult {
  ok: boolean;
  violation: number;
  violationName: string;
  errorName: string;
  /** Parameterized error display, e.g. "ExceedsPerTxCap ($500.00 > $25.00 cap)". */
  errorDetail: string;
  copy: string;
  raw: boolean;
  rails: RailCheck[];
  checkedAtBlock: bigint;
  frozenOverride: boolean;
}

/** Storage slot of `paused[owner]` (mapping at slot 3 in AgentPolicyVault). */
export function pausedSlot(owner: Address): Hex {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [owner, 3n]));
}

const TRUE_WORD: Hex = '0x0000000000000000000000000000000000000000000000000000000000000001';

/**
 * Live read-only simulation of an agent payment against Chain 46630:
 * checkPolicy for the violation code, eth_call for the true revert payload,
 * plus a per-rail checklist from live reads. Never broadcasts.
 * With `frozenOverride`, the kill-switch is flipped inside the eth_call via a
 * storage state override, so the real contract code executes the frozen path
 * (the demo vault itself is not frozen — labelled honestly in the UI).
 */
export async function simulatePayment(
  owner: Address,
  agent: Address,
  target: Address,
  amount: bigint,
  opts?: { frozenOverride?: boolean },
): Promise<SimulationResult> {
  const frozenOverride = Boolean(opts?.frozenOverride);
  const stateOverride = frozenOverride
    ? [{ address: VAULT, stateDiff: [{ slot: pausedSlot(owner), value: TRUE_WORD }] }]
    : undefined;

  const checkData = encodeFunctionData({ abi: vaultAbi, functionName: 'checkPolicy', args: [owner, agent, target, amount] });

  const [checkRaw, pausedLive, pol, remaining, allowedTarget, balance, block] = await Promise.all([
    publicClient.call({ account: agent, to: VAULT, data: checkData, stateOverride }),
    publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'paused', args: [owner] }) as Promise<boolean>,
    publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'policies', args: [owner, agent] }) as Promise<
      readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean]
    >,
    publicClient.readContract({
      address: VAULT,
      abi: vaultAbi,
      functionName: 'remainingDailyAllowance',
      args: [owner, agent],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: VAULT,
      abi: vaultAbi,
      functionName: 'isTargetAllowed',
      args: [owner, agent, target],
    }) as Promise<boolean>,
    publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'balances', args: [owner] }) as Promise<bigint>,
    publicClient.getBlockNumber(),
  ]);

  const [ok, violationRaw] = decodeFunctionResult({
    abi: vaultAbi,
    functionName: 'checkPolicy',
    data: checkRaw.data ?? '0x',
  }) as readonly [boolean, number];
  const violation = Number(violationRaw);
  const maxPerTx = pol[0];
  const dailyCap = pol[1];
  const expiry = pol[5];
  const active = pol[6];
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const paused = frozenOverride ? true : pausedLive;

  // ABI-aware simulation of the real payment: viem decodes parameterized
  // custom errors (ExceedsPerTxCap etc.) against the frozen ABI.
  let decoded: DecodedError = { name: 'None', detail: 'None', copy: 'Policy check passed — this payment is allowed.', raw: false };
  let callOk = false;
  try {
    await publicClient.simulateContract({
      address: VAULT,
      abi: vaultAbi,
      functionName: 'agentPay',
      args: [owner, target, amount],
      account: agent,
      stateOverride,
    });
    callOk = true;
  } catch (e) {
    decoded = decodeRevert(e);
  }

  const rails: RailCheck[] = [
    {
      label: 'Kill-switch',
      pass: !paused,
      detail: paused ? (frozenOverride ? 'Frozen (simulated)' : 'Vault is frozen by the owner') : 'Vault is not frozen',
    },
    {
      label: 'Agent session',
      pass: active && expiry > nowSec,
      detail: !active ? 'No active policy for this agent' : expiry > nowSec ? `Active until ${fmtDate(expiry)}` : 'Session expired',
    },
    {
      label: 'Per-transaction cap',
      pass: amount <= maxPerTx,
      detail: `$${fmt(amount)} vs $${fmt(maxPerTx)} cap`,
    },
    {
      label: 'Merchant allowlist',
      pass: allowedTarget,
      detail: allowedTarget ? 'Recipient is allowlisted' : 'Recipient is NOT allowlisted',
    },
    {
      label: 'Rolling 24h allowance',
      pass: amount <= remaining,
      detail: `$${fmt(remaining)} of $${fmt(dailyCap)} left`,
    },
    {
      label: 'Vault balance',
      pass: balance >= amount,
      detail: `Vault holds $${fmt(balance)}`,
    },
  ];

  const finalOk = ok && callOk;
  return {
    ok: finalOk,
    violation,
    violationName: VIOLATIONS[violation] ?? 'Unknown',
    errorName: finalOk ? 'None' : decoded.name,
    errorDetail: finalOk ? 'None' : decoded.detail,
    copy: finalOk ? 'Allowed — every guardrail passes.' : decoded.copy,
    raw: decoded.raw,
    rails,
    checkedAtBlock: block,
    frozenOverride,
  };
}
