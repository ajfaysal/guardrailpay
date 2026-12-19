import {
  createPublicClient,
  defineChain,
  http,
  formatUnits,
  parseUnits,
  decodeErrorResult,
  type Address,
  type Hex,
} from 'viem';
import { vaultAbi } from './abi';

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

export const publicClient = createPublicClient({
  chain: robinhoodTestnet,
  transport: http('https://rpc.testnet.chain.robinhood.com'),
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

export const DECIMALS = 6;

export function fmt(amount: bigint | undefined, maxFrac = 2): string {
  if (amount === undefined) return '—';
  const n = Number(formatUnits(amount, DECIMALS));
  return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: maxFrac });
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

export function violationCopy(code: number, amount?: bigint, cap?: bigint): string {
  switch (VIOLATIONS[code]) {
    case 'None':
      return 'Policy check passed — this payment is allowed.';
    case 'OwnerPaused':
      return 'Blocked: the vault is frozen by the owner (kill-switch active).';
    case 'AgentNotActive':
      return 'Blocked: this agent has no active policy (never registered or revoked).';
    case 'SessionExpired':
      return 'Blocked: the agent session has expired.';
    case 'ZeroAmount':
      return 'Blocked: amount must be greater than zero.';
    case 'ZeroTarget':
      return 'Blocked: target address is empty.';
    case 'ExceedsPerTxCap':
      return amount !== undefined && cap !== undefined
        ? `Blocked: $${fmt(amount)} exceeds the $${fmt(cap)} per-transaction cap.`
        : 'Blocked: amount exceeds the per-transaction cap.';
    case 'TargetNotAllowed':
      return 'Blocked: this recipient is not on the agent allowlist.';
    case 'ExceedsDailyCap':
      return 'Blocked: amount exceeds the remaining rolling 24h allowance.';
    case 'InsufficientBalance':
      return 'Blocked: vault balance is too low for this payment.';
    default:
      return 'Blocked by policy.';
  }
}

export interface DecodedError {
  name: string;
  copy: string;
  raw: boolean;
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

/** Decode a revert from any thrown viem error; handles raw/empty reverts (N1). */
export function decodeRevert(err: unknown): DecodedError {
  const e = err as { data?: Hex; cause?: unknown; message?: string; walk?: (fn: (x: unknown) => boolean) => unknown };
  // viem nests revert data in cause chains; walk them.
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    const data = (cur as { data?: Hex }).data;
    if (data && data !== '0x' && data.length >= 10) {
      try {
        const decoded = decodeErrorResult({ abi: vaultAbi, data });
        return { name: decoded.errorName, copy: errorCopy(decoded.errorName, decoded.args ?? []), raw: false };
      } catch {
        /* fall through */
      }
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  void e;
  return {
    name: 'RawRevert',
    copy: 'Blocked: the transaction reverted without a decodable reason (treated as a validation failure — no funds moved).',
    raw: true,
  };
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
