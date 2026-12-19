import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createWalletClient,
  custom,
  http,
  encodeFunctionData,
  parseEther,
  isAddress,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { vaultAbi, mockUsdgAbi } from './lib/abi';
import {
  robinhoodTestnet,
  publicClient,
  VAULT,
  MOCK_USDG,
  DEMO_OWNER,
  DEMO_AGENT,
  CLOUD_API,
  RWA_DCA,
  STRANGER,
  REPO_URL,
  fmt,
  fmtInt,
  fmtEth,
  fmtDate,
  fmtDateTime,
  nowTime,
  parseUsdg,
  shortAddr,
  txUrl,
  addrUrl,
  VIOLATIONS,
  violationCopy,
  decodeRevert,
  PROOF_TXS,
  simulatePayment,
  ensureRobinhoodChain,
  isUserRejection,
  CHAIN_ID_HEX,
  DAPP_URL,
  METAMASK_DEEP_LINK,
  COINBASE_DEEP_LINK,
  type DiscoveredWallet,
  type Eip1193Provider,
  type SimulationResult,
} from './lib/chain';

const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`;
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

/* ---------------- types ---------------- */

interface Policy {
  maxPerTx: bigint;
  dailyCap: bigint;
  bucketTokens: bigint;
  nonce: bigint;
  lastRefill: bigint;
  expiry: bigint;
  active: boolean;
}

interface PendingIncrease {
  maxPerTx: bigint;
  dailyCap: bigint;
  expiry: bigint;
  effectiveAt: bigint;
  exists: boolean;
}

interface LogEntry {
  id: number;
  kind: 'success' | 'blocked' | 'info';
  title: string;
  copy: string;
  hash?: string;
  time: string;
}

interface Toast {
  id: number;
  kind: 'success' | 'blocked' | 'info';
  title: string;
  copy: string;
  hash?: string;
}

interface ChainState {
  walletBalance?: bigint;
  vaultBalance?: bigint;
  paused?: boolean;
  policy?: Policy;
  remaining?: bigint;
  pending?: PendingIncrease;
  guardian?: Address;
  agentGas?: bigint;
  cloudApiBalance?: bigint;
  blockNumber?: bigint;
  checks?: Record<string, { ok: boolean; violation: number }>;
  allowed?: Record<string, boolean>;
  pendingTargets?: Record<string, bigint>;
  loaded?: boolean;
}

const ZERO_POLICY: Policy = {
  maxPerTx: 0n,
  dailyCap: 0n,
  bucketTokens: 0n,
  nonce: 0n,
  lastRefill: 0n,
  expiry: 0n,
  active: false,
};

type ScenarioKey = 'honest' | 'drain' | 'offList';

/* ---------------- small components ---------------- */

function ShieldMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="8" fill="#0e131b" stroke="rgba(255,255,255,0.14)" />
      <path d="M16 5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V8l8-3z" fill="none" stroke="#00c805" strokeWidth="2" />
      <path d="M11.5 15.5h9M11.5 19h6" stroke="#00c805" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function ExtLink({ href, children, className = '' }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`ext-link ${className}`}>
      {children}
    </a>
  );
}

function Stat({ label, value, accent, loading }: { label: string; value?: string; accent?: boolean; loading?: boolean }) {
  return (
    <div className="card-inset px-4 py-3">
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
      {loading ? (
        <div className="skeleton mt-2 h-6 w-24" aria-label="Loading" />
      ) : (
        <div className={`mt-1 truncate font-mono text-lg font-bold tabular-nums sm:text-xl ${accent ? 'text-[#00c805]' : 'text-white'}`}>{value}</div>
      )}
    </div>
  );
}

function AllowanceBar({ remaining, cap, loading }: { remaining?: bigint; cap?: bigint; loading?: boolean }) {
  if (loading || remaining === undefined || cap === undefined || cap === 0n) {
    return (
      <div>
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="font-semibold">Rolling 24h allowance</span>
          <span className="skeleton h-4 w-20" />
        </div>
        <div className="skeleton mt-2 h-2.5 w-full" />
      </div>
    );
  }
  const pct = Math.min(100, Math.max(0, (Number(remaining) / Number(cap)) * 100));
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-400">Rolling 24h allowance</span>
        <span className="font-mono font-bold tabular-nums text-white">
          ${fmt(remaining)} <span className="text-slate-500">/ ${fmt(cap)}</span>
        </span>
      </div>
      <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/5" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="allowance-fill h-full rounded-full bg-gradient-to-r from-[#10b981] to-[#00c805]" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-slate-500">Refills continuously — no window boundary to exploit.</div>
    </div>
  );
}

function RailList({ rails }: { rails: SimulationResult['rails'] }) {
  return (
    <ul className="mt-3 space-y-1.5">
      {rails.map((r) => (
        <li key={r.label} className="flex items-center gap-2 text-[13px]">
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold ${r.pass ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>
            {r.pass ? '✓' : '✕'}
          </span>
          <span className="font-semibold text-slate-200">{r.label}</span>
          <span className="ml-auto text-right font-mono text-[12px] tabular-nums text-slate-400">{r.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- EIP-6963 wallet discovery ---------------- */

function useDiscoveredWallets(): DiscoveredWallet[] {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  useEffect(() => {
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193Provider }>).detail;
      if (!detail?.info?.uuid || !detail.provider) return;
      setWallets((prev) => {
        if (prev.some((w) => w.uuid === detail.info.uuid)) return prev;
        return [...prev, { uuid: detail.info.uuid, name: detail.info.name, icon: detail.info.icon, rdns: detail.info.rdns, provider: detail.provider }];
      });
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, []);
  return wallets;
}

function legacyProvider(): Eip1193Provider | null {
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  return eth ?? null;
}

/* ---------------- app ---------------- */

export default function App() {
  const discovered = useDiscoveredWallets();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<'sim' | 'console'>('sim');
  const [modalOpen, setModalOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [owner, setOwner] = useState<Address | null>(null);
  const [walletName, setWalletName] = useState<string>('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const activeProvider = useRef<Eip1193Provider | null>(null);

  const [agentAccount, setAgentAccount] = useState<PrivateKeyAccount | null>(null);
  const [demo, setDemo] = useState<ChainState>({});
  const [mine, setMine] = useState<ChainState>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  // simulator state
  const [simResults, setSimResults] = useState<Partial<Record<ScenarioKey, SimulationResult>>>({});
  const [simBusy, setSimBusy] = useState<ScenarioKey | null>(null);

  // walkthrough state
  const [walkStep, setWalkStep] = useState(-1);
  const [walkPlaying, setWalkPlaying] = useState(false);
  const walkTimer = useRef<number | null>(null);

  // form state
  const [depositAmt, setDepositAmt] = useState('1000');
  const [withdrawAmt, setWithdrawAmt] = useState('');
  const [maxPerTx, setMaxPerTx] = useState('25');
  const [dailyCap, setDailyCap] = useState('100');
  const [expiryDays, setExpiryDays] = useState('7');
  const [guardianInput, setGuardianInput] = useState('');
  const [customTarget, setCustomTarget] = useState('');
  const [targetError, setTargetError] = useState<string | null>(null);
  const [useCloud, setUseCloud] = useState(true);
  const [useRwa, setUseRwa] = useState(true);
  const [customTargets, setCustomTargets] = useState<Address[]>([]);
  const [ackCancel, setAckCancel] = useState(false);
  const [signedMode, setSignedMode] = useState(false);

  const logId = useRef(0);
  const toastId = useRef(0);

  const pushToast = useCallback((kind: Toast['kind'], title: string, copy: string, hash?: string) => {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, kind, title, copy, hash }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 7000);
  }, []);

  const pushLog = useCallback(
    (kind: LogEntry['kind'], title: string, copy: string, hash?: string, toast = true) => {
      logId.current += 1;
      setLog((prev) => [{ id: logId.current, kind, title, copy, hash, time: nowTime() }, ...prev].slice(0, 30));
      if (toast) pushToast(kind, title, copy, hash);
    },
    [pushToast],
  );

  /* agent session key (browser-local) */
  useEffect(() => {
    let key = localStorage.getItem('grp-agent-key') as Hex | null;
    if (!key) {
      key = generatePrivateKey();
      localStorage.setItem('grp-agent-key', key);
    }
    setAgentAccount(privateKeyToAccount(key));
  }, []);

  const regenerateAgent = () => {
    const key = generatePrivateKey();
    localStorage.setItem('grp-agent-key', key);
    setAgentAccount(privateKeyToAccount(key));
    pushLog('info', 'New agent session key generated', 'The previous agent key was replaced in this browser. Register a policy for the new agent address to continue.');
  };

  /* ---------------- wallet connect ---------------- */

  const attachProviderListeners = useCallback(
    (provider: Eip1193Provider) => {
      if (!provider.on) return;
      provider.on('accountsChanged', ((accounts: string[]) => {
        if (!accounts.length) {
          setOwner(null);
          setWalletClient(null);
          pushToast('info', 'Wallet disconnected', 'Your wallet disconnected. Live simulation mode still works without a wallet.');
        } else {
          setOwner(accounts[0] as Address);
        }
      }) as never);
      provider.on('chainChanged', ((cid: string) => setWalletChainId(parseInt(cid, 16))) as never);
      provider.on('disconnect', (() => {
        setOwner(null);
        setWalletClient(null);
        setWalletChainId(null);
      }) as never);
    },
    [pushToast],
  );

  const connectWith = useCallback(
    async (provider: Eip1193Provider, name: string, rdns?: string) => {
      setConnecting(name);
      try {
        const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
        if (!accounts.length) throw new Error('No account was shared by the wallet. Unlock your wallet and try again.');
        await ensureRobinhoodChain(provider);
        const wc = createWalletClient({ chain: robinhoodTestnet, transport: custom(provider as never) });
        const cid = await wc.getChainId();
        activeProvider.current = provider;
        attachProviderListeners(provider);
        setOwner(accounts[0] as Address);
        setWalletName(name);
        setWalletChainId(cid);
        setWalletClient(wc);
        if (rdns) localStorage.setItem('grp-wallet-rdns', rdns);
        setModalOpen(false);
        pushLog('success', 'Wallet connected', `${name} · ${shortAddr(accounts[0])} is on Robinhood Chain Testnet (46630).`);
      } catch (e) {
        if (isUserRejection(e)) {
          pushToast('blocked', 'Connection rejected', 'You rejected the connection in your wallet. Nothing was shared — tap Connect Wallet to try again.');
        } else if (e instanceof Error && /Robinhood|network|wallet/i.test(e.message)) {
          pushToast('blocked', 'Could not connect', e.message);
        } else {
          pushToast('blocked', 'Could not connect', decodeRevert(e).copy);
        }
      } finally {
        setConnecting(null);
      }
    },
    [attachProviderListeners, pushLog, pushToast],
  );

  const disconnect = useCallback(() => {
    setOwner(null);
    setWalletClient(null);
    setWalletChainId(null);
    setWalletName('');
    activeProvider.current = null;
    localStorage.removeItem('grp-wallet-rdns');
    pushToast('info', 'Disconnected', 'Wallet disconnected. Live RPC simulation mode is still fully available.');
  }, [pushToast]);

  const switchNetwork = useCallback(async () => {
    const provider = activeProvider.current ?? legacyProvider();
    if (!provider) {
      setModalOpen(true);
      return;
    }
    try {
      await ensureRobinhoodChain(provider);
      const cid = (await provider.request({ method: 'eth_chainId' })) as string;
      setWalletChainId(parseInt(cid, 16));
      pushToast('success', 'Network switched', 'You are now on Robinhood Chain Testnet (46630).');
    } catch (e) {
      pushToast('blocked', 'Network switch failed', e instanceof Error ? e.message : decodeRevert(e).copy);
    }
  }, [pushToast]);

  /* silent reconnect for a previously used EIP-6963 wallet */
  useEffect(() => {
    const rdns = localStorage.getItem('grp-wallet-rdns');
    if (!rdns || owner) return;
    const found = discovered.find((w) => w.rdns === rdns);
    if (!found) return;
    void (async () => {
      try {
        const accounts = (await found.provider.request({ method: 'eth_accounts' })) as string[];
        if (!accounts.length) return;
        const wc = createWalletClient({ chain: robinhoodTestnet, transport: custom(found.provider as never) });
        const cid = await wc.getChainId();
        activeProvider.current = found.provider;
        attachProviderListeners(found.provider);
        setOwner(accounts[0] as Address);
        setWalletName(found.name);
        setWalletChainId(cid);
        setWalletClient(wc);
      } catch {
        /* stay disconnected */
      }
    })();
  }, [discovered, owner, attachProviderListeners]);

  const copyDappUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(DAPP_URL);
      pushToast('success', 'Copied!', 'dApp URL copied — paste it into your wallet browser (Rabby, Trust, OKX).');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = DAPP_URL;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      pushToast('success', 'Copied!', 'dApp URL copied — paste it into your wallet browser (Rabby, Trust, OKX).');
    }
  }, [pushToast]);

  /* ---------------- chain reads ---------------- */

  const readState = useCallback(async (own: Address, agent: Address): Promise<ChainState> => {
    const [walletBalance, vaultBalance, paused, pol, remaining, pend, guardian, agentGas, cloudApiBalance, blockNumber] =
      await Promise.all([
        publicClient.readContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'balanceOf', args: [own] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'balances', args: [own] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'paused', args: [own] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'policies', args: [own, agent] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'remainingDailyAllowance', args: [own, agent] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'pendingIncreases', args: [own, agent] }),
        publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'guardians', args: [own] }),
        publicClient.getBalance({ address: agent }),
        publicClient.readContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'balanceOf', args: [CLOUD_API] }),
        publicClient.getBlockNumber(),
      ]);
    const p = pol as unknown as readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean];
    const pe = pend as unknown as readonly [bigint, bigint, bigint, bigint, boolean];
    const policy: Policy = { maxPerTx: p[0], dailyCap: p[1], bucketTokens: p[2], nonce: p[3], lastRefill: p[4], expiry: p[5], active: p[6] };
    const pending: PendingIncrease = { maxPerTx: pe[0], dailyCap: pe[1], expiry: pe[2], effectiveAt: pe[3], exists: pe[4] };

    const scenarios: Record<string, { target: Address; amount: bigint }> = {
      honest: { target: CLOUD_API, amount: parseUsdg('10') },
      drain: { target: CLOUD_API, amount: parseUsdg('500') },
      offList: { target: STRANGER, amount: parseUsdg('5') },
      frozen: { target: CLOUD_API, amount: parseUsdg('5') },
    };
    const checks: ChainState['checks'] = {};
    await Promise.all(
      Object.entries(scenarios).map(async ([k, s]) => {
        const r = (await publicClient.readContract({
          address: VAULT,
          abi: vaultAbi,
          functionName: 'checkPolicy',
          args: [own, agent, s.target, s.amount],
        })) as unknown as readonly [boolean, number];
        checks[k] = { ok: r[0], violation: Number(r[1]) };
      }),
    );
    const allowed: Record<string, boolean> = {};
    const pendingTargets: Record<string, bigint> = {};
    await Promise.all(
      [CLOUD_API, RWA_DCA, ...customTargets].map(async (t) => {
        allowed[t] = (await publicClient.readContract({
          address: VAULT,
          abi: vaultAbi,
          functionName: 'isTargetAllowed',
          args: [own, agent, t],
        })) as boolean;
        const pt = (await publicClient.readContract({
          address: VAULT,
          abi: vaultAbi,
          functionName: 'pendingTargets',
          args: [own, agent, t],
        })) as unknown as readonly [bigint, bigint];
        pendingTargets[t] = pt[0];
      }),
    );
    return {
      walletBalance: walletBalance as bigint,
      vaultBalance: vaultBalance as bigint,
      paused: paused as boolean,
      policy,
      remaining: remaining as bigint,
      pending,
      guardian: guardian as Address,
      agentGas,
      cloudApiBalance: cloudApiBalance as bigint,
      blockNumber,
      checks,
      allowed,
      pendingTargets,
      loaded: true,
    };
  }, [customTargets]);

  const refresh = useCallback(async () => {
    try {
      setDemo(await readState(DEMO_OWNER, DEMO_AGENT));
    } catch {
      /* RPC hiccup: keep last state */
    }
    if (owner && agentAccount) {
      try {
        setMine(await readState(owner, agentAccount.address));
      } catch {
        /* keep last state */
      }
    }
  }, [readState, owner, agentAccount]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 6000);
    return () => clearInterval(t);
  }, [refresh]);

  /* ---------------- tx helpers ---------------- */

  const ownerWrite = useCallback(
    async (label: string, fn: (wc: WalletClient) => Promise<Hex>): Promise<Hex | null> => {
      if (!walletClient || !owner) {
        setModalOpen(true);
        pushToast('info', 'Connect your wallet first', 'Owner actions need a connected wallet on Robinhood Chain Testnet.');
        return null;
      }
      setBusy(label);
      try {
        const hash = await fn(walletClient);
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status === 'success') {
          pushLog('success', label, 'Confirmed onchain.', hash);
          await refresh();
          return hash;
        }
        pushLog('blocked', label, 'Transaction reverted onchain.', hash);
        return null;
      } catch (e) {
        if (isUserRejection(e)) pushLog('info', label, 'Rejected in wallet — nothing was sent.');
        else pushLog('blocked', label, decodeRevert(e).copy);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [walletClient, owner, pushLog, pushToast, refresh],
  );

  /** Send an agent tx that is allowed to revert onchain (real explorer proof). */
  const agentSend = useCallback(
    async (label: string, data: Hex, successCopy: string): Promise<boolean> => {
      if (!agentAccount || !owner) return false;
      setBusy(label);
      try {
        const awc = createWalletClient({ account: agentAccount, chain: robinhoodTestnet, transport: http() });
        const hash = await awc.sendTransaction({ to: VAULT, data });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status === 'success') {
          pushLog('success', label, successCopy, hash);
          await refresh();
          return true;
        }
        let copy = 'Reverted onchain — $0 lost.';
        try {
          await publicClient.call({ account: agentAccount.address, to: VAULT, data });
        } catch (e) {
          copy = `${decodeRevert(e).copy} $0 lost.`;
        }
        pushLog('blocked', `${label} — Attack Blocked Onchain`, copy, hash);
        await refresh();
        return false;
      } catch (e) {
        pushLog('blocked', label, decodeRevert(e).copy);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [agentAccount, owner, pushLog, refresh],
  );

  /* ---------------- owner actions ---------------- */

  const mint = () =>
    ownerWrite('Mint test mUSDG', (wc) =>
      wc.writeContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'faucet', account: owner!, chain: robinhoodTestnet }),
    );

  const deposit = async () => {
    const amount = parseUsdg(depositAmt || '0');
    if (amount === 0n) return;
    const allowance = (await publicClient.readContract({
      address: MOCK_USDG,
      abi: mockUsdgAbi,
      functionName: 'allowance',
      args: [owner!, VAULT],
    })) as bigint;
    if (allowance < amount) {
      const ok = await ownerWrite('Approve mUSDG', (wc) =>
        wc.writeContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'approve', args: [VAULT, amount], account: owner!, chain: robinhoodTestnet }),
      );
      if (!ok) return;
    }
    await ownerWrite(`Deposit $${fmt(amount)} mUSDG`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'deposit', args: [amount], account: owner!, chain: robinhoodTestnet }),
    );
  };

  const withdraw = (amount: bigint) =>
    ownerWrite(`Withdraw $${fmt(amount)} mUSDG`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'withdraw', args: [amount], account: owner!, chain: robinhoodTestnet }),
    );

  const fundAgentGas = () =>
    ownerWrite('Fund agent gas (0.001 ETH)', (wc) =>
      wc.sendTransaction({ to: agentAccount!.address, value: parseEther('0.001'), account: owner!, chain: robinhoodTestnet }),
    );

  const selectedTargets = useMemo<Address[]>(() => {
    const t: Address[] = [];
    if (useCloud) t.push(CLOUD_API);
    if (useRwa) t.push(RWA_DCA);
    t.push(...customTargets);
    return t;
  }, [useCloud, useRwa, customTargets]);

  const isNonIncrease = useMemo(() => {
    const cur = mine.policy ?? ZERO_POLICY;
    if (!cur.active) return false;
    return parseUsdg(maxPerTx || '0') <= cur.maxPerTx && parseUsdg(dailyCap || '0') <= cur.dailyCap;
  }, [mine.policy, maxPerTx, dailyCap]);

  const needsCancelAck = Boolean(mine.pending?.exists && isNonIncrease);

  const register = async () => {
    if (!agentAccount) return;
    if (needsCancelAck && !ackCancel) {
      pushLog('info', 'Pending increase warning', 'A timelocked cap increase is pending. Submitting this non-increase update will cancel it. Tick the acknowledgement to proceed.');
      return;
    }
    const expiry = BigInt(Math.floor(Date.now() / 1000) + Number(expiryDays || '7') * 86400);
    const ok = await ownerWrite('Set agent policy', (wc) =>
      wc.writeContract({
        address: VAULT,
        abi: vaultAbi,
        functionName: 'registerAgent',
        args: [agentAccount.address, parseUsdg(maxPerTx || '0'), parseUsdg(dailyCap || '0'), selectedTargets, expiry],
        account: owner!,
        chain: robinhoodTestnet,
      }),
    );
    if (ok) setAckCancel(false);
  };

  const setGuardian = () => {
    if (!isAddress(guardianInput)) {
      pushToast('blocked', 'Guardian address invalid', 'Paste a valid 0x address for the pause-only guardian.');
      return;
    }
    void ownerWrite('Set guardian', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setGuardian', args: [guardianInput as Address], account: owner!, chain: robinhoodTestnet }),
    );
  };

  const addCustomTarget = () => {
    const v = customTarget.trim();
    if (!v) {
      setTargetError('Enter a target address first — the field is empty.');
      return;
    }
    if (!isAddress(v)) {
      setTargetError('That is not a valid address. Paste a full 0x… address (42 characters).');
      return;
    }
    if (v.toLowerCase() === VAULT.toLowerCase()) {
      setTargetError('The vault itself cannot be a payment target (the contract rejects it).');
      return;
    }
    setTargetError(null);
    setCustomTargets((prev) => [...new Set([...prev, v as Address])]);
    setCustomTarget('');
    pushToast('success', 'Target added', `${shortAddr(v)} added to the allowlist selection.`);
  };

  const removeTarget = (t: Address) =>
    ownerWrite(`Remove target ${shortAddr(t)}`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setTargetAllowed', args: [agentAccount!.address, t, false], account: owner!, chain: robinhoodTestnet }),
    );

  const scheduleTarget = (t: Address) =>
    ownerWrite(`Schedule target ${shortAddr(t)} (timelocked)`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setTargetAllowed', args: [agentAccount!.address, t, true], account: owner!, chain: robinhoodTestnet }),
    );

  const activateTarget = (t: Address) =>
    ownerWrite(`Activate target ${shortAddr(t)}`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'activateTarget', args: [owner!, agentAccount!.address, t], account: owner!, chain: robinhoodTestnet }),
    );

  const executeIncrease = () =>
    ownerWrite('Execute pending increase', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'executePendingIncrease', args: [owner!, agentAccount!.address], account: owner!, chain: robinhoodTestnet }),
    );

  const cancelIncrease = () =>
    ownerWrite('Cancel pending increase', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'cancelPendingIncrease', args: [agentAccount!.address], account: owner!, chain: robinhoodTestnet }),
    );

  const pause = () =>
    ownerWrite('Emergency freeze', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'emergencyPause', account: owner!, chain: robinhoodTestnet }),
    );

  const guardianPause = () =>
    ownerWrite('Guardian pause', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'guardianPause', args: [owner!], account: owner!, chain: robinhoodTestnet }),
    );

  const unpause = () =>
    ownerWrite('Unpause vault', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'unpause', account: owner!, chain: robinhoodTestnet }),
    );

  /* ---------------- simulator ---------------- */

  const SCENARIOS: Record<ScenarioKey, { target: Address; amount: bigint; label: string }> = {
    honest: { target: CLOUD_API, amount: parseUsdg('10'), label: 'Honest agent $10 to CloudAPI' },
    drain: { target: CLOUD_API, amount: parseUsdg('500'), label: 'Prompt-injection drain $500' },
    offList: { target: STRANGER, amount: parseUsdg('5'), label: 'Off-allowlist payment $5' },
  };

  const runSimulation = async (key: ScenarioKey) => {
    const s = SCENARIOS[key];
    setSimBusy(key);
    try {
      const useMine = Boolean(owner && agentAccount && mine.policy?.active);
      const own = useMine ? owner! : DEMO_OWNER;
      const ag = useMine ? agentAccount!.address : DEMO_AGENT;
      const result = await simulatePayment(own, ag, s.target, s.amount);
      setSimResults((prev) => ({ ...prev, [key]: result }));
      pushLog(
        result.ok ? 'success' : 'blocked',
        `${s.label} — live simulation`,
        result.ok ? 'Allowed by every onchain guardrail.' : `${result.errorName}: ${result.copy}`,
        undefined,
        false,
      );
    } catch (e) {
      pushToast('blocked', 'Simulation failed', `Could not reach Chain 46630 RPC. ${decodeRevert(e).copy}`);
    } finally {
      setSimBusy(null);
    }
  };

  const broadcastScenario = async (key: ScenarioKey) => {
    if (!agentAccount || !owner) return;
    const s = SCENARIOS[key];
    if (key === 'honest' && signedMode) {
      setBusy('Honest agent $10 (EIP-712 signed)');
      try {
        const domainRes = (await publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'eip712Domain' })) as unknown as readonly [string, string, string, bigint, Address, string, bigint[]];
        const nonce = mine.policy?.nonce ?? 0n;
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
        const signature = await agentAccount.signTypedData({
          domain: { name: domainRes[1], version: domainRes[2], chainId: Number(domainRes[3]), verifyingContract: domainRes[4] },
          types: {
            PaymentIntent: [
              { name: 'owner', type: 'address' },
              { name: 'agent', type: 'address' },
              { name: 'target', type: 'address' },
              { name: 'amount', type: 'uint256' },
              { name: 'nonce', type: 'uint256' },
              { name: 'deadline', type: 'uint256' },
            ],
          },
          primaryType: 'PaymentIntent',
          message: { owner, agent: agentAccount.address, target: CLOUD_API, amount: parseUsdg('10'), nonce, deadline },
        });
        const data = encodeFunctionData({
          abi: vaultAbi,
          functionName: 'agentPayWithSignature',
          args: [owner, agentAccount.address, CLOUD_API, parseUsdg('10'), nonce, deadline, signature],
        });
        setBusy(null);
        await agentSend('Honest agent $10 (EIP-712 signed)', data, 'Signed payment intent executed onchain. Balance and 24h allowance updated.');
      } catch (e) {
        pushLog('blocked', 'Honest agent $10 (EIP-712 signed)', decodeRevert(e).copy);
        setBusy(null);
      }
      return;
    }
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, s.target, s.amount] });
    await agentSend(s.label, data, key === 'honest' ? 'Payment confirmed onchain. Vault balance and rolling allowance updated.' : 'Unexpected: payment succeeded.');
  };

  const frozenPay = () => {
    if (!owner) return;
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, CLOUD_API, parseUsdg('5')] });
    void agentSend('Valid $5 while frozen', data, 'Payment succeeded (vault was not frozen).');
  };

  /* ---------------- 60-second walkthrough ---------------- */

  const stopWalkthrough = useCallback(() => {
    if (walkTimer.current) window.clearInterval(walkTimer.current);
    walkTimer.current = null;
    setWalkPlaying(false);
  }, []);

  const playWalkthrough = useCallback(() => {
    stopWalkthrough();
    setTab('sim');
    setWalkPlaying(true);
    setWalkStep(0);
    pushLog('info', 'Proof walkthrough started', 'Replaying the six verified Chain 46630 proof transactions in order.', undefined, false);
    let i = 0;
    walkTimer.current = window.setInterval(() => {
      const t = PROOF_TXS[i];
      if (t) {
        pushLog(t.ok ? 'success' : 'blocked', `Step ${i + 1}: ${t.step}`, t.outcome, t.hash, false);
      }
      i += 1;
      if (i >= PROOF_TXS.length) {
        stopWalkthrough();
        setWalkStep(PROOF_TXS.length);
        pushLog('success', 'Walkthrough complete', 'Honest payment settled, both attacks reverted onchain, the freeze held, and the owner withdrew while frozen. Every step links to the explorer.', undefined, false);
        return;
      }
      setWalkStep(i);
    }, 2600);
  }, [pushLog, stopWalkthrough]);

  useEffect(() => () => stopWalkthrough(), [stopWalkthrough]);

  /* ---------------- full autopilot demo (connected) ---------------- */

  const runDemo = async () => {
    if (!owner || !agentAccount || demoRunning) return;
    setDemoRunning(true);
    setTab('console');
    try {
      pushLog('info', '60-second demo started', 'Autopilot runs the full honest-vs-rogue sequence onchain. Watch each proof land in Activity.');
      let s = await readState(owner, agentAccount.address);
      if ((s.walletBalance ?? 0n) < parseUsdg('1000')) await mint();
      s = await readState(owner, agentAccount.address);
      if ((s.vaultBalance ?? 0n) < parseUsdg('1000')) {
        setDepositAmt('1000');
        await deposit();
      }
      s = await readState(owner, agentAccount.address);
      if ((s.agentGas ?? 0n) < parseEther('0.0005')) await fundAgentGas();
      s = await readState(owner, agentAccount.address);
      if (!s.policy?.active) {
        setMaxPerTx('25');
        setDailyCap('100');
        setExpiryDays('7');
        const expiry = BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
        await ownerWrite('Set agent policy ($25/tx · $100/24h)', (wc) =>
          wc.writeContract({
            address: VAULT,
            abi: vaultAbi,
            functionName: 'registerAgent',
            args: [agentAccount.address, parseUsdg('25'), parseUsdg('100'), [CLOUD_API, RWA_DCA], expiry],
            account: owner,
            chain: robinhoodTestnet,
          }),
        );
      }
      await broadcastScenario('honest');
      await broadcastScenario('drain');
      await broadcastScenario('offList');
      await pause();
      frozenPay();
      await new Promise((r) => setTimeout(r, 2000));
      s = await readState(owner, agentAccount.address);
      if ((s.vaultBalance ?? 0n) > 0n) await withdraw(s.vaultBalance!);
      await unpause();
      pushLog('success', 'Demo complete', 'Honest payment passed, both attacks reverted onchain, freeze held, and the owner withdrew while frozen.');
    } finally {
      setDemoRunning(false);
      await refresh();
    }
  };

  /* ---------------- derived ---------------- */

  const wrongChain = owner !== null && walletChainId !== null && walletChainId !== robinhoodTestnet.id;
  const policy = mine.policy ?? ZERO_POLICY;
  const simState = owner && mine.policy?.active ? mine : demo;
  const simUsingMine = Boolean(owner && mine.policy?.active);
  const demoLoaded = Boolean(demo.loaded);

  const goTo = (targetTab: 'sim' | 'console', hash: string) => {
    setTab(targetTab);
    setMenuOpen(false);
    window.setTimeout(() => {
      document.querySelector(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const navItems: { label: string; action: () => void }[] = [
    { label: 'Live proof', action: () => goTo('sim', '#proof') },
    { label: 'Simulator', action: () => goTo('sim', '#simulator') },
    { label: 'Console', action: () => goTo('console', '#console') },
    { label: 'Kill-switch', action: () => goTo('console', '#killswitch') },
    { label: 'How it works', action: () => goTo(tab, '#how') },
    { label: 'Roadmap', action: () => goTo(tab, '#roadmap') },
  ];

  const scenarioBadge = (key: ScenarioKey) => {
    const c = simState.checks?.[key];
    if (!simState.loaded) return <Badge>Reading Chain 46630…</Badge>;
    if (!c) return <Badge>Checking policy…</Badge>;
    if (c.ok) return <Badge tone="green">Live pre-flight: allowed</Badge>;
    return <Badge tone="red">Live pre-flight: {VIOLATIONS[c.violation]}</Badge>;
  };

  const simBanner = (key: ScenarioKey) => {
    const r = simResults[key];
    if (!r) return null;
    const honestEmptyVault = key === 'honest' && !r.ok && r.errorName === 'InsufficientBalance' && r.rails.slice(0, 5).every((x) => x.pass);
    return (
      <div className={`mt-3 rounded-xl border p-3.5 ${r.ok ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-red-500/50 bg-red-500/10'}`} role="status">
        <div className={`text-sm font-extrabold ${r.ok ? 'text-emerald-300' : 'text-red-300'}`}>
          {r.ok ? '✓ ALLOWED' : `✕ BLOCKED — ${r.errorName}`}
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-200">
          {honestEmptyVault
            ? 'Every guardrail passes — cap, allowlist and rolling allowance all approve this payment. The demo vault is simply empty: proof step 6 withdrew the funds to prove they can never be trapped. Connect a wallet and fund your own vault to watch it settle.'
            : r.copy}
        </p>
        <RailList rails={r.rails} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge tone={r.ok ? 'green' : 'red'}>Live Chain 46630 RPC Simulation — Connect Wallet to Broadcast</Badge>
          <span className="font-mono text-[11px] text-slate-500">block #{fmtInt(r.checkedAtBlock)}</span>
          {honestEmptyVault && (
            <ExtLink href={txUrl(PROOF_TXS[5].hash)} className="text-[12px]">
              See the withdrawal tx ↗
            </ExtLink>
          )}
        </div>
      </div>
    );
  };

  /* ---------------- render ---------------- */

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#07090d]">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#07090d]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <ShieldMark />
          <div className="min-w-0">
            <div className="truncate text-base font-extrabold tracking-tight text-white">GuardRailPay</div>
            <div className="hidden text-[11px] text-slate-400 sm:block">USDG firewall for AI agents</div>
          </div>
          <nav className="ml-auto hidden items-center gap-5 text-sm font-semibold text-slate-300 lg:flex">
            {navItems.map((n) => (
              <button key={n.label} onClick={n.action} className="hover:text-[#00c805]">
                {n.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 lg:ml-0">
            <span className="hidden sm:block">
              <span className="badge badge-slate" title="Live Robinhood Chain Testnet block">
                <span className="live-dot inline-block h-2 w-2 rounded-full bg-[#00c805]" />
                {demoLoaded ? `46630 · #${fmtInt(demo.blockNumber)}` : '46630 · syncing…'}
              </span>
            </span>
            {owner ? (
              <div className="flex items-center gap-2">
                <span className={`badge ${wrongChain ? 'badge-red' : 'badge-green'}`}>
                  <span className="live-dot inline-block h-2 w-2 rounded-full bg-current" />
                  {shortAddr(owner)}
                </span>
                <button onClick={disconnect} className="btn btn-ghost !min-h-[40px] !px-3 !py-2 text-[13px]" title={walletName ? `Connected with ${walletName}` : 'Disconnect'}>
                  Disconnect
                </button>
              </div>
            ) : (
              <button onClick={() => setModalOpen(true)} className="btn btn-primary !min-h-[40px] !px-3.5 !py-2 text-[13px]">
                Connect Wallet
              </button>
            )}
            <button
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-xl text-slate-200 lg:hidden"
            >
              {menuOpen ? '✕' : '☰'}
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="border-t border-white/[0.08] px-4 py-3 lg:hidden">
            <div className="grid gap-1">
              {navItems.map((n) => (
                <button key={n.label} onClick={n.action} className="rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-slate-200 hover:bg-white/[0.05]">
                  {n.label}
                </button>
              ))}
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="rounded-lg px-3 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-white/[0.05]">
                GitHub repository ↗
              </a>
              {!owner && (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    setModalOpen(true);
                  }}
                  className="btn btn-primary mt-2 w-full"
                >
                  Connect Wallet
                </button>
              )}
            </div>
          </nav>
        )}
      </header>

      {wrongChain && (
        <div className="border-b border-amber-500/30 bg-amber-500/10">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-2.5 text-sm text-amber-200">
            <span>Your wallet is connected to the wrong network. GuardRailPay runs on Robinhood Chain Testnet.</span>
            <button onClick={() => void switchNetwork()} className="btn btn-primary !min-h-[36px] !px-3 !py-1.5 text-[13px]">
              Switch to Robinhood Chain Testnet (46630)
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 pb-20">
        {/* hero */}
        <section className="hero-glow -mx-4 px-4 py-10 sm:py-14">
          <div className="grid items-center gap-8 lg:grid-cols-2">
            <div className="rise-in">
              <span className="badge badge-green">
                <span className="live-dot inline-block h-2 w-2 rounded-full bg-[#00c805]" />
                Live on Robinhood Chain Testnet · 46630{demoLoaded ? ` · block #${fmtInt(demo.blockNumber)}` : ''}
              </span>
              <h1 className="mt-5 text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl">
                The Non-Custodial USDG Firewall for AI Agents
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
                Give an AI agent a budget, not your wallet — hard onchain caps, merchant allowlists and an instant
                kill-switch keep every automated payment inside rails you set.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  onClick={() => {
                    playWalkthrough();
                    window.setTimeout(() => document.querySelector('#proof')?.scrollIntoView({ behavior: 'smooth' }), 60);
                  }}
                  className="btn btn-primary"
                >
                  ▶ Play 60s Live Proof
                </button>
                {owner ? (
                  <button onClick={() => goTo('console', '#console')} className="btn btn-secondary">
                    Open Owner Console
                  </button>
                ) : (
                  <button onClick={() => setModalOpen(true)} className="btn btn-secondary">
                    Connect Wallet
                  </button>
                )}
              </div>
              <div className="mt-6 flex flex-wrap gap-2">
                <a href={`${REPO_URL}#testing`} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
                  ✓ 81/81 Tests Pass ↗
                </a>
                <a href={`${REPO_URL}#testing`} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
                  ✓ 100% Coverage ↗
                </a>
                <a href={SECURITY_URL} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
                  ✓ Slither Clean ↗
                </a>
                <a href={addrUrl(VAULT)} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
                  ✓ Blockscout Verified ↗
                </a>
              </div>
            </div>

            {/* live attack vs guardrail preview */}
            <div className="card rise-in p-5 sm:p-6" aria-label="Live attack versus guardrail preview">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-300">Live Attack vs. Guardrail</h2>
                <Badge tone={demo.paused ? 'red' : 'green'}>{!demoLoaded ? 'Syncing…' : demo.paused ? 'Demo vault frozen' : 'Demo vault active'}</Badge>
              </div>
              <div className="mt-4 space-y-3">
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/[0.07] p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-lg font-bold tabular-nums text-white">$10.00</span>
                    <span className="text-sm font-semibold text-slate-200">Honest Payment → CloudAPI</span>
                    <span className="badge badge-green ml-auto">ALLOWED</span>
                  </div>
                  <p className="mt-1 text-[13px] text-slate-400">Inside the $25.00 cap, allowlisted merchant — settled onchain.</p>
                  <ExtLink href={txUrl(PROOF_TXS[0].hash)} className="mt-1 inline-block font-mono text-[11px]">
                    {PROOF_TXS[0].hash.slice(0, 18)}… ↗
                  </ExtLink>
                </div>
                <div className="rounded-xl border border-red-500/40 bg-red-500/[0.07] p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-lg font-bold tabular-nums text-white">$500.00</span>
                    <span className="text-sm font-semibold text-slate-200">Prompt-Injection Drain</span>
                    <span className="badge badge-red ml-auto">BLOCKED ONCHAIN · $0 Lost</span>
                  </div>
                  <p className="mt-1 text-[13px] text-slate-400">Reverted by the per-transaction cap — the contract refused the transfer.</p>
                  <ExtLink href={txUrl(PROOF_TXS[1].hash)} className="mt-1 inline-block font-mono text-[11px]">
                    {PROOF_TXS[1].hash.slice(0, 18)}… ↗
                  </ExtLink>
                </div>
              </div>
              <div className="mt-5">
                <AllowanceBar remaining={demo.remaining} cap={demo.policy?.dailyCap} loading={!demoLoaded} />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="card-inset px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Per-tx cap</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-white">{demoLoaded ? `$${fmt(demo.policy?.maxPerTx)}` : '…'}</div>
                </div>
                <div className="card-inset px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Demo vault</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-white">{demoLoaded ? `$${fmt(demo.vaultBalance)}` : '…'}</div>
                </div>
                <div className="card-inset px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">CloudAPI paid</div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#00c805]">{demoLoaded ? `$${fmt(demo.cloudApiBalance)}` : '…'}</div>
                </div>
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
                Live reads from Chain 46630. The demo vault holds $0.00 because proof step 6 withdrew the funds — run the
                simulator below against live chain state, no wallet needed.
              </p>
            </div>
          </div>
        </section>

        {/* tabs */}
        <div className="mt-4 flex rounded-2xl border border-white/[0.08] bg-[#0e131b] p-1.5" role="tablist" aria-label="Workspace">
          <button
            role="tab"
            aria-selected={tab === 'sim'}
            onClick={() => setTab('sim')}
            className={`min-h-[48px] flex-1 rounded-xl px-3 py-2.5 text-sm font-extrabold transition ${tab === 'sim' ? 'bg-[#00c805] text-[#04150a]' : 'text-slate-300 hover:bg-white/[0.05]'}`}
          >
            Live Simulator &amp; Onchain Proof
          </button>
          <button
            role="tab"
            aria-selected={tab === 'console'}
            onClick={() => setTab('console')}
            className={`min-h-[48px] flex-1 rounded-xl px-3 py-2.5 text-sm font-extrabold transition ${tab === 'console' ? 'bg-[#00c805] text-[#04150a]' : 'text-slate-300 hover:bg-white/[0.05]'}`}
          >
            Owner Vault Console
          </button>
        </div>

        {tab === 'sim' && (
          <div className="mt-6 grid gap-6">
            {/* simulator */}
            <section id="simulator" className="card scroll-mt-24 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-white">Try to break the firewall</h2>
                  <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-400">
                    Every button runs against live Chain 46630 state right now — no wallet needed. Blocked attacks show
                    the exact onchain reason; nothing is staged.
                  </p>
                </div>
                <Badge tone="green" >{simUsingMine ? 'Simulating your vault' : 'Simulating the live demo vault'}</Badge>
              </div>

              <label className="mt-4 flex cursor-pointer items-center gap-3 text-sm text-slate-200">
                <input type="checkbox" checked={signedMode} onChange={(e) => setSignedMode(e.target.checked)} className="h-5 w-5 accent-[#00c805]" />
                Honest payment via EIP-712 signed intent when broadcasting (agentPayWithSignature)
              </label>

              <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold tabular-nums text-white">$10.00</span>
                    <span className="text-sm font-bold text-white">Honest agent payment</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-400">Pays CloudAPI inside every rail: under the cap, allowlisted, within the rolling allowance.</p>
                  <div className="mt-3">{scenarioBadge('honest')}</div>
                  <div className="mt-3 flex flex-col gap-2">
                    <button className="btn btn-primary w-full" onClick={() => void runSimulation('honest')} disabled={simBusy !== null}>
                      {simBusy === 'honest' ? 'Checking Chain 46630…' : 'Run honest agent ($10)'}
                    </button>
                    {owner && (
                      <button className="btn btn-secondary w-full" onClick={() => void broadcastScenario('honest')} disabled={busy !== null || wrongChain}>
                        Broadcast $10 onchain
                      </button>
                    )}
                  </div>
                  {simBanner('honest')}
                </div>

                <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.04] p-4">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold tabular-nums text-white">$500.00</span>
                    <span className="text-sm font-bold text-white">Prompt-injection drain</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-400">A hijacked agent tries to drain the vault in one shot. The per-transaction cap must stop it.</p>
                  <div className="mt-3">{scenarioBadge('drain')}</div>
                  <div className="mt-3 flex flex-col gap-2">
                    <button className="btn btn-danger w-full" onClick={() => void runSimulation('drain')} disabled={simBusy !== null}>
                      {simBusy === 'drain' ? 'Checking Chain 46630…' : 'Simulate $500 drain'}
                    </button>
                    {owner && (
                      <button className="btn btn-secondary w-full" onClick={() => void broadcastScenario('drain')} disabled={busy !== null || wrongChain}>
                        Broadcast drain attempt
                      </button>
                    )}
                  </div>
                  {simBanner('drain')}
                </div>

                <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.04] p-4">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold tabular-nums text-white">$5.00</span>
                    <span className="text-sm font-bold text-white">Off-allowlist payment</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-400">A small payment to an attacker address that was never allowlisted. Size does not matter — the list does.</p>
                  <div className="mt-3">{scenarioBadge('offList')}</div>
                  <div className="mt-3 flex flex-col gap-2">
                    <button className="btn btn-danger w-full" onClick={() => void runSimulation('offList')} disabled={simBusy !== null}>
                      {simBusy === 'offList' ? 'Checking Chain 46630…' : 'Simulate off-allowlist'}
                    </button>
                    {owner && (
                      <button className="btn btn-secondary w-full" onClick={() => void broadcastScenario('offList')} disabled={busy !== null || wrongChain}>
                        Broadcast off-list attempt
                      </button>
                    )}
                  </div>
                  {simBanner('offList')}
                </div>
              </div>

              {simState.loaded && simState.checks && (
                <p className="mt-4 text-xs leading-relaxed text-slate-500">
                  Live pre-flight detail — honest: {violationCopy(simState.checks.honest.violation)} Drain:{' '}
                  {violationCopy(simState.checks.drain.violation, parseUsdg('500'), simState.policy?.maxPerTx)} Off-list:{' '}
                  {violationCopy(simState.checks.offList.violation)}
                </p>
              )}
              {!owner && (
                <p className="mt-3 text-[13px] text-slate-400">
                  Want to broadcast real transactions?{' '}
                  <button onClick={() => setModalOpen(true)} className="font-bold text-[#00c805] underline underline-offset-2">
                    Connect a wallet
                  </button>{' '}
                  — the Owner Console funds your own vault in two taps.
                </p>
              )}
            </section>

            {/* proof walkthrough + receipts */}
            <section id="proof" className="card scroll-mt-24 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-white">Verified Onchain Proof</h2>
                  <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-400">
                    Six real transactions on Robinhood Chain Testnet: honest payment, two blocked attacks, emergency
                    freeze, a payment blocked while frozen, and the owner withdrawing while frozen. Press play — or open
                    any receipt on the explorer.
                  </p>
                </div>
                <div className="ml-auto flex gap-2">
                  {walkPlaying ? (
                    <button onClick={stopWalkthrough} className="btn btn-danger">
                      ■ Stop walkthrough
                    </button>
                  ) : (
                    <button onClick={playWalkthrough} className="btn btn-primary">
                      ▶ Play 60-Second Proof Walkthrough
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Demo vault balance" value={`$${fmt(demo.vaultBalance)}`} loading={!demoLoaded} />
                <Stat label="Vault status" value={demo.paused ? 'Frozen' : 'Active'} accent={!demo.paused} loading={!demoLoaded} />
                <Stat label="Agent caps (tx / 24h)" value={`$${fmt(demo.policy?.maxPerTx)} / $${fmt(demo.policy?.dailyCap)}`} loading={!demoLoaded} />
                <Stat label="Chain block" value={`#${fmtInt(demo.blockNumber)}`} accent loading={!demoLoaded} />
              </div>
              <div className="mt-4">
                <AllowanceBar remaining={demo.remaining} cap={demo.policy?.dailyCap} loading={!demoLoaded} />
              </div>

              {walkStep >= 0 && (
                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-semibold">Walkthrough progress</span>
                    <span className="font-mono tabular-nums">
                      {Math.min(walkStep + 1, PROOF_TXS.length)} / {PROOF_TXS.length}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white/5">
                    <div
                      className="allowance-fill h-full rounded-full bg-[#00c805]"
                      style={{ width: `${(Math.min(walkStep + 1, PROOF_TXS.length) / PROOF_TXS.length) * 100}%` }}
                    />
                  </div>
                </div>
              )}

              <ol className="mt-5 space-y-3">
                {PROOF_TXS.map((t, i) => {
                  const active = walkPlaying && walkStep === i;
                  const done = walkStep > i || walkStep >= PROOF_TXS.length;
                  return (
                    <li
                      key={t.hash}
                      className={`flex gap-3 rounded-xl border p-3.5 transition ${
                        active
                          ? 'step-active border-[#00c805]/60 bg-emerald-500/[0.06]'
                          : done
                            ? 'border-white/[0.12] bg-white/[0.02]'
                            : 'border-white/[0.08] bg-white/[0.015]'
                      }`}
                    >
                      <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold ${t.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>
                        {done && !active ? '✓' : i + 1}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white">{t.step}</div>
                        <div className={`text-sm ${t.ok ? 'text-emerald-300' : 'text-red-300'}`}>{t.outcome}</div>
                        <ExtLink href={txUrl(t.hash)} className="break-all font-mono text-[11px]">
                          {t.hash} ↗
                        </ExtLink>
                      </div>
                      {active && <span className="badge badge-green ml-auto self-start">Replaying…</span>}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-4 text-sm text-slate-400">
                Contracts:{' '}
                <ExtLink href={addrUrl(VAULT)}>AgentPolicyVault ↗</ExtLink> · <ExtLink href={addrUrl(MOCK_USDG)}>MockUSDG ↗</ExtLink> — both
                source-verified on the explorer.
              </p>
            </section>

            {/* activity */}
            <section className="card p-5 sm:p-6" aria-label="Activity">
              <h2 className="text-lg font-extrabold text-white">Activity</h2>
              {log.length === 0 ? (
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Nothing yet — run a simulation above or press <strong className="text-slate-200">Play 60-Second Proof Walkthrough</strong> and
                  every step will be logged here with its explorer link.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {log.map((e) => (
                    <li key={e.id} className="card-inset p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`badge ${e.kind === 'success' ? 'badge-green' : e.kind === 'blocked' ? 'badge-red' : 'badge-slate'}`}>
                          {e.kind === 'success' ? '✓' : e.kind === 'blocked' ? '✕' : '•'} {e.title}
                        </span>
                        <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-500">{e.time}</span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-300">{e.copy}</p>
                      {e.hash && (
                        <ExtLink href={txUrl(e.hash)} className="mt-1 inline-block break-all font-mono text-[11px]">
                          {e.hash} ↗
                        </ExtLink>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === 'console' && (
          <div id="console" className="mt-6 grid scroll-mt-24 gap-6">
            {!owner ? (
              <section className="card p-6 text-center sm:p-10">
                <div className="mx-auto flex max-w-md flex-col items-center">
                  <ShieldMark size={48} />
                  <h2 className="mt-4 text-2xl font-extrabold text-white">Owner Vault Console</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">
                    Fund a vault with free test mUSDG, set your agent's caps and allowlist, then try to break your own
                    rails. Everything runs on Robinhood Chain Testnet — no real funds, no fees beyond testnet gas.
                  </p>
                  <button onClick={() => setModalOpen(true)} className="btn btn-primary mt-5">
                    Connect Wallet
                  </button>
                  <button onClick={() => setTab('sim')} className="btn btn-ghost mt-3">
                    Continue in Live RPC Simulation Mode
                  </button>
                  <p className="mt-4 text-[12px] text-slate-500">MetaMask, Rabby, Coinbase Wallet, Brave and mobile wallet browsers supported.</p>
                </div>
              </section>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <h2 className="text-2xl font-extrabold text-white">Owner Vault Console</h2>
                    <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-400">
                      Connected as <span className="font-mono text-slate-200">{shortAddr(owner)}</span>
                      {walletName ? ` via ${walletName}` : ''}. Fund the vault, set the rails, then attack them from the
                      simulator.
                    </p>
                  </div>
                  <button onClick={() => void runDemo()} disabled={demoRunning || wrongChain} className="btn btn-primary ml-auto">
                    {demoRunning ? 'Demo running…' : '▶ Run the full 60-second demo'}
                  </button>
                </div>
                {busy && (
                  <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" role="status">
                    Working: {busy}…
                  </p>
                )}

                {/* vault & funding */}
                <section className="card p-5 sm:p-6">
                  <h3 className="text-lg font-extrabold text-white">Vault &amp; Funding</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-400">
                    Mint free test mUSDG, deposit into your vault, withdraw any time — withdrawals keep working even
                    while the vault is frozen.
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Wallet mUSDG" value={`$${fmt(mine.walletBalance)}`} loading={!mine.loaded} />
                    <Stat label="Vault balance" value={`$${fmt(mine.vaultBalance)}`} accent loading={!mine.loaded} />
                    <Stat label="Vault status" value={mine.paused ? 'Frozen' : 'Active'} loading={!mine.loaded} />
                    <Stat label="Agent gas (ETH)" value={fmtEth(mine.agentGas)} loading={!mine.loaded} />
                  </div>
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <button className="btn btn-primary" onClick={() => void mint()} disabled={busy !== null || wrongChain}>
                      Mint test mUSDG (10,000)
                    </button>
                    <label className="text-sm text-slate-300">
                      Deposit amount
                      <input value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} inputMode="decimal" className="input mt-1 block w-36" />
                    </label>
                    <button className="btn btn-primary" onClick={() => void deposit()} disabled={busy !== null || wrongChain}>
                      Approve + Deposit
                    </button>
                    <label className="text-sm text-slate-300">
                      Withdraw amount
                      <input value={withdrawAmt} onChange={(e) => setWithdrawAmt(e.target.value)} placeholder="e.g. 990" inputMode="decimal" className="input mt-1 block w-36" />
                    </label>
                    <button className="btn btn-secondary" onClick={() => void withdraw(parseUsdg(withdrawAmt || '0'))} disabled={busy !== null || wrongChain || !withdrawAmt}>
                      Withdraw (works while paused)
                    </button>
                  </div>
                </section>

                {/* policy builder */}
                <section className="card p-5 sm:p-6">
                  <h3 className="text-lg font-extrabold text-white">Policy Builder — set the agent's rails</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-400">
                    Per-transaction cap, rolling 24h velocity cap (continuous token bucket — no window-boundary
                    doubling), merchant allowlist, session expiry and a pause-only guardian. Limit increases are
                    timelocked 24h; decreases and freezes are instant.
                  </p>

                  <div className="card-inset mt-4 p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Agent session key (this browser)</div>
                        <div className="font-mono text-sm text-white">{agentAccount ? shortAddr(agentAccount.address) : '…'}</div>
                      </div>
                      <div className="ml-auto flex flex-wrap gap-2">
                        <button className="btn btn-ghost" onClick={() => void fundAgentGas()} disabled={busy !== null || wrongChain}>
                          Fund agent gas
                        </button>
                        <button className="btn btn-ghost" onClick={regenerateAgent}>
                          New agent key
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-500">
                      The session key lives only in this browser and can only spend inside the policy you set — the
                      vault contract rejects anything outside it. It needs a little testnet ETH for gas.
                    </p>
                  </div>

                  <div className="mt-4 grid items-end gap-3 sm:grid-cols-3">
                    <label className="text-sm text-slate-300">
                      Max per transaction (mUSDG)
                      <input value={maxPerTx} onChange={(e) => setMaxPerTx(e.target.value)} inputMode="decimal" className="input mt-1" />
                    </label>
                    <label className="text-sm text-slate-300">
                      Rolling 24h cap (mUSDG)
                      <input value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} inputMode="decimal" className="input mt-1" />
                    </label>
                    <label className="text-sm text-slate-300">
                      Session expiry (days)
                      <input value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} inputMode="numeric" className="input mt-1" />
                    </label>
                  </div>

                  <div className="mt-4">
                    <div className="text-sm font-semibold text-slate-200">Allowlist (only these recipients can ever be paid)</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        onClick={() => setUseCloud((v) => !v)}
                        className={`min-h-[40px] rounded-full border px-3.5 py-2 text-sm font-bold ${useCloud ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200' : 'border-white/10 bg-white/[0.03] text-slate-400'}`}
                      >
                        CloudAPI {useCloud ? '✓' : ''}
                      </button>
                      <button
                        onClick={() => setUseRwa((v) => !v)}
                        className={`min-h-[40px] rounded-full border px-3.5 py-2 text-sm font-bold ${useRwa ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200' : 'border-white/10 bg-white/[0.03] text-slate-400'}`}
                      >
                        RWA-DCA {useRwa ? '✓' : ''}
                      </button>
                      {customTargets.map((t) => (
                        <span key={t} className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-emerald-400 bg-emerald-500/15 px-3.5 py-2 font-mono text-sm font-bold text-emerald-200">
                          {shortAddr(t)}
                          <button aria-label={`Remove ${t}`} onClick={() => setCustomTargets((prev) => prev.filter((x) => x !== t))} className="text-red-300">
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="mt-3 flex flex-wrap items-start gap-2">
                      <div className="min-w-[220px] flex-1">
                        <input
                          value={customTarget}
                          onChange={(e) => {
                            setCustomTarget(e.target.value);
                            setTargetError(null);
                          }}
                          placeholder="Custom target 0x…"
                          aria-invalid={Boolean(targetError)}
                          className={`input font-mono text-sm ${targetError ? 'input-error' : ''}`}
                        />
                        {targetError && (
                          <p className="mt-1.5 text-[13px] font-semibold text-red-300" role="alert">
                            {targetError}
                          </p>
                        )}
                      </div>
                      <button className="btn btn-ghost" onClick={addCustomTarget}>
                        Add target
                      </button>
                    </div>
                  </div>

                  {policy.active && (
                    <div className="card-inset mt-4 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="green">Policy active</Badge>
                        <span className="text-sm text-slate-300">
                          ${fmt(policy.maxPerTx)}/tx · ${fmt(policy.dailyCap)} rolling 24h · expires {fmtDate(policy.expiry)}
                        </span>
                      </div>
                      <div className="mt-3">
                        <AllowanceBar remaining={mine.remaining} cap={policy.dailyCap} loading={!mine.loaded} />
                      </div>
                      <div className="mt-3 grid gap-2 text-sm">
                        {[CLOUD_API, RWA_DCA, ...customTargets].map((t) => {
                          const allowedNow = mine.allowed?.[t];
                          const pendAt = mine.pendingTargets?.[t] ?? 0n;
                          const ready = pendAt > 0n && pendAt <= BigInt(Math.floor(Date.now() / 1000));
                          return (
                            <div key={t} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] px-3 py-2">
                              <span className="font-mono text-xs text-slate-300">{t === CLOUD_API ? 'CloudAPI' : t === RWA_DCA ? 'RWA-DCA' : shortAddr(t)}</span>
                              {allowedNow ? (
                                <Badge tone="green">Allowed</Badge>
                              ) : pendAt > 0n ? (
                                <Badge tone="amber">{ready ? 'Activation ready' : 'Timelock pending'}</Badge>
                              ) : (
                                <Badge tone="red">Not allowed</Badge>
                              )}
                              <span className="ml-auto flex gap-2">
                                {allowedNow && (
                                  <button className="text-xs font-bold text-red-300 underline" onClick={() => void removeTarget(t)} disabled={busy !== null}>
                                    Remove (setTargetAllowed false)
                                  </button>
                                )}
                                {!allowedNow && pendAt === 0n && (
                                  <button className="text-xs font-bold text-emerald-300 underline" onClick={() => void scheduleTarget(t)} disabled={busy !== null}>
                                    Schedule add (24h timelock)
                                  </button>
                                )}
                                {ready && (
                                  <button className="text-xs font-bold text-emerald-300 underline" onClick={() => void activateTarget(t)} disabled={busy !== null}>
                                    Activate
                                  </button>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        Removing a target takes effect instantly (setTargetAllowed(false)) and also cancels any pending
                        activation for it. Adding a target to a live agent is timelocked 24h.
                      </p>
                    </div>
                  )}

                  {mine.pending?.exists && (
                    <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                      <div className="text-sm font-bold text-amber-200">Pending timelocked increase</div>
                      <p className="mt-1 text-sm text-amber-100/90">
                        New caps ${fmt(mine.pending.maxPerTx)}/tx · ${fmt(mine.pending.dailyCap)}/24h become executable at{' '}
                        {fmtDateTime(mine.pending.effectiveAt)}.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button className="btn btn-primary" onClick={() => void executeIncrease()} disabled={busy !== null}>
                          Execute increase
                        </button>
                        <button className="btn btn-ghost" onClick={() => void cancelIncrease()} disabled={busy !== null}>
                          Cancel increase
                        </button>
                      </div>
                    </div>
                  )}

                  {needsCancelAck && (
                    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100">
                      <input type="checkbox" checked={ackCancel} onChange={(e) => setAckCancel(e.target.checked)} className="mt-0.5 h-5 w-5 accent-red-400" />
                      <span>
                        <strong>Warning:</strong> a timelocked cap increase is pending, and this update does not raise
                        caps — submitting it will <strong>cancel the pending increase</strong> onchain. I understand and
                        want to proceed.
                      </span>
                    </label>
                  )}

                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <button className="btn btn-primary" onClick={() => void register()} disabled={busy !== null || wrongChain || selectedTargets.length === 0}>
                      {policy.active ? 'Update policy' : 'Register agent policy'}
                    </button>
                    <label className="text-sm text-slate-300">
                      Guardian (pause-only, optional)
                      <input
                        value={guardianInput}
                        onChange={(e) => setGuardianInput(e.target.value)}
                        placeholder={mine.guardian && mine.guardian !== '0x0000000000000000000000000000000000000000' ? shortAddr(mine.guardian) : '0x…'}
                        className="input mt-1 block w-56 font-mono text-sm"
                      />
                    </label>
                    <button className="btn btn-ghost" onClick={setGuardian} disabled={busy !== null || wrongChain}>
                      Set guardian
                    </button>
                  </div>
                  {mine.guardian && mine.guardian !== '0x0000000000000000000000000000000000000000' && (
                    <p className="mt-2 text-xs text-slate-500">
                      Current guardian: <span className="font-mono">{mine.guardian}</span> (can freeze agent spending, can never move funds)
                    </p>
                  )}
                </section>

                {/* kill-switch */}
                <section id="killswitch" className="card scroll-mt-24 p-5 sm:p-6">
                  <h3 className="text-lg font-extrabold text-white">Emergency Kill-Switch</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-400">
                    One tap freezes all agent spending instantly — the owner or the pause-only guardian can pull it.
                    Owner withdrawals keep working while frozen, so funds can never be trapped.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Badge tone={mine.paused ? 'red' : 'green'}>{mine.paused ? 'Vault frozen' : 'Vault active'}</Badge>
                    <button className="btn btn-danger" onClick={() => void pause()} disabled={busy !== null || wrongChain || mine.paused}>
                      1-click emergency freeze
                    </button>
                    <button className="btn btn-secondary" onClick={() => void guardianPause()} disabled={busy !== null || wrongChain || mine.paused}>
                      Guardian pause
                    </button>
                    <button className="btn btn-secondary" onClick={() => void unpause()} disabled={busy !== null || wrongChain || !mine.paused}>
                      Unpause
                    </button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <button className="btn btn-danger" onClick={frozenPay} disabled={busy !== null || wrongChain}>
                      Test blocked $5 while frozen
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={() => mine.vaultBalance && void withdraw(mine.vaultBalance)}
                      disabled={busy !== null || wrongChain || !mine.vaultBalance}
                    >
                      Owner withdraw all (${fmt(mine.vaultBalance)})
                    </button>
                  </div>
                  <p className="mt-3 text-[13px] text-slate-400">
                    Freeze the vault, watch a valid $5 payment revert with OwnerPaused, then withdraw everything while
                    still frozen — that is the zero-fund-lock guarantee, live.
                  </p>
                </section>
              </>
            )}
          </div>
        )}

        {/* how it works */}
        <section id="how" className="mt-14 scroll-mt-24">
          <h2 className="text-2xl font-extrabold text-white">How it works</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">
            Your money stays in your vault. The agent gets a session key that can only spend inside rails the contract
            enforces on every single payment — no trust in the agent, the app, or the model required.
          </p>

          <div className="card mt-5 overflow-x-auto p-5 sm:p-6">
            <svg viewBox="0 0 880 250" className="mx-auto w-full min-w-[640px] max-w-4xl" role="img" aria-label="Architecture flow: Owner Wallet funds the AgentPolicyVault, which enforces per-transaction cap, rolling 24h bucket, allowlist and kill-switch for the agent session key; allowed payments reach the merchant, attacks are blocked.">
              <defs>
                <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#10b981" />
                </marker>
                <marker id="arr-red" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#ef4444" />
                </marker>
              </defs>
              {/* owner */}
              <rect x="10" y="85" width="150" height="80" rx="12" fill="#111826" stroke="rgba(255,255,255,0.16)" />
              <text x="85" y="118" textAnchor="middle" fill="#ffffff" fontSize="15" fontWeight="700">Owner Wallet</text>
              <text x="85" y="140" textAnchor="middle" fill="#94a3b8" fontSize="11">funds · sets rails · withdraws</text>
              {/* vault */}
              <rect x="230" y="45" width="300" height="160" rx="14" fill="#0e131b" stroke="#00c805" strokeWidth="1.5" />
              <text x="380" y="75" textAnchor="middle" fill="#00c805" fontSize="16" fontWeight="800">AgentPolicyVault</text>
              <text x="380" y="95" textAnchor="middle" fill="#94a3b8" fontSize="11">non-custodial USDG vault · Chain 46630</text>
              <rect x="252" y="110" width="128" height="34" rx="8" fill="rgba(16,185,129,0.1)" stroke="rgba(16,185,129,0.4)" />
              <text x="316" y="132" textAnchor="middle" fill="#6ee7b7" fontSize="12" fontWeight="700">Per-Tx Cap</text>
              <rect x="392" y="110" width="128" height="34" rx="8" fill="rgba(16,185,129,0.1)" stroke="rgba(16,185,129,0.4)" />
              <text x="456" y="132" textAnchor="middle" fill="#6ee7b7" fontSize="12" fontWeight="700">Rolling 24h Bucket</text>
              <rect x="252" y="154" width="128" height="34" rx="8" fill="rgba(16,185,129,0.1)" stroke="rgba(16,185,129,0.4)" />
              <text x="316" y="176" textAnchor="middle" fill="#6ee7b7" fontSize="12" fontWeight="700">Allowlist</text>
              <rect x="392" y="154" width="128" height="34" rx="8" fill="rgba(239,68,68,0.1)" stroke="rgba(239,68,68,0.45)" />
              <text x="456" y="176" textAnchor="middle" fill="#fca5a5" fontSize="12" fontWeight="700">Kill-Switch</text>
              {/* agent */}
              <rect x="600" y="85" width="150" height="80" rx="12" fill="#111826" stroke="rgba(255,255,255,0.16)" />
              <text x="675" y="118" textAnchor="middle" fill="#ffffff" fontSize="15" fontWeight="700">Agent Session Key</text>
              <text x="675" y="140" textAnchor="middle" fill="#94a3b8" fontSize="11">spends inside the rails</text>
              {/* merchant / blocked */}
              <rect x="790" y="30" width="84" height="56" rx="10" fill="rgba(16,185,129,0.1)" stroke="rgba(16,185,129,0.45)" />
              <text x="832" y="55" textAnchor="middle" fill="#6ee7b7" fontSize="12" fontWeight="700">Merchant</text>
              <text x="832" y="72" textAnchor="middle" fill="#94a3b8" fontSize="10">paid ✓</text>
              <rect x="790" y="164" width="84" height="56" rx="10" fill="rgba(239,68,68,0.1)" stroke="rgba(239,68,68,0.45)" />
              <text x="832" y="189" textAnchor="middle" fill="#fca5a5" fontSize="12" fontWeight="700">Attack</text>
              <text x="832" y="206" textAnchor="middle" fill="#94a3b8" fontSize="10">blocked ✕</text>
              {/* arrows */}
              <line x1="160" y1="125" x2="226" y2="125" stroke="#10b981" strokeWidth="2" markerEnd="url(#arr)" />
              <line x1="530" y1="125" x2="596" y2="125" stroke="#10b981" strokeWidth="2" markerEnd="url(#arr)" />
              <path d="M750 105 C 775 90, 780 75, 788 62" fill="none" stroke="#10b981" strokeWidth="2" markerEnd="url(#arr)" />
              <path d="M750 145 C 775 160, 780 175, 788 188" fill="none" stroke="#ef4444" strokeWidth="2" markerEnd="url(#arr-red)" />
              <text x="675" y="195" textAnchor="middle" fill="#64748b" fontSize="10">every payment checked onchain</text>
            </svg>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="card p-5">
              <h3 className="font-extrabold text-white">Hard spending rails</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                A per-transaction cap plus a continuously refilling 24h budget. Even a fully hijacked agent cannot
                spend one cent beyond them — the contract simply refuses.
              </p>
            </div>
            <div className="card p-5">
              <h3 className="font-extrabold text-white">Only approved merchants</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                Payments can only reach addresses you allowlisted. Adding a new one takes 24h to activate; removing
                one is instant. Raising any limit is timelocked the same way.
              </p>
            </div>
            <div className="card p-5">
              <h3 className="font-extrabold text-white">Instant freeze, never trapped</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                One tap — by you or a pause-only guardian — stops all agent spending. Your withdrawals keep working
                while frozen, so your money is always reachable.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <a href={`${REPO_URL}#testing`} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
              ✓ 81/81 Tests Pass ↗
            </a>
            <a href={`${REPO_URL}#testing`} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
              ✓ 100% Coverage ↗
            </a>
            <a href={SECURITY_URL} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
              ✓ Slither Clean ↗
            </a>
            <a href={addrUrl(VAULT)} target="_blank" rel="noopener noreferrer" className="badge badge-green hover:bg-emerald-500/20">
              ✓ Blockscout Verified ↗
            </a>
            <a href={SECURITY_URL} target="_blank" rel="noopener noreferrer" className="badge badge-slate hover:bg-white/10">
              Threat model &amp; design limits ↗
            </a>
          </div>
        </section>

        {/* roadmap */}
        <section id="roadmap" className="mt-14 scroll-mt-24">
          <h2 className="text-2xl font-extrabold text-white">Roadmap</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">
            The vault is live and verified on testnet today. Next: mainnet with native USDG, gasless agent payments,
            and real merchant adoption.
          </p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card border-emerald-500/30 p-5">
              <div className="flex items-center gap-2">
                <span className="badge badge-green">Testnet Live ✓</span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Now</span>
              </div>
              <h3 className="mt-3 font-extrabold text-white">Verified vault + live proof</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                AgentPolicyVault deployed and source-verified on Robinhood Chain Testnet with a public onchain proof
                trail and this interactive demo.
              </p>
            </div>
            <div className="card p-5">
              <div className="flex items-center gap-2">
                <span className="badge badge-slate">M1</span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Weeks 1–4</span>
              </div>
              <h3 className="mt-3 font-extrabold text-white">Mainnet &amp; audit</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                Deploy on Robinhood Chain Mainnet (4663) with native USDG, complete external security review, and
                publish an open-source TypeScript SDK for agent frameworks.
              </p>
            </div>
            <div className="card p-5">
              <div className="flex items-center gap-2">
                <span className="badge badge-slate">M2</span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Weeks 5–8</span>
              </div>
              <h3 className="mt-3 font-extrabold text-white">x402 middleware &amp; gasless UX</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                An x402-compatible HTTP 402 payment adapter using GuardRailPay signed intents, with sponsored gas so
                retail users pay zero gas per agent payment.
              </p>
            </div>
            <div className="card p-5">
              <div className="flex items-center gap-2">
                <span className="badge badge-slate">M3</span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Weeks 9–12</span>
              </div>
              <h3 className="mt-3 font-extrabold text-white">Adoption pilot</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                Onboard pilot API and commerce merchants plus active funded vaults for recurring bills and automated
                RWA DCA on Robinhood Chain.
              </p>
            </div>
          </div>
        </section>

        {/* footer */}
        <footer className="mt-16 border-t border-white/[0.08] pt-8">
          <div className="flex flex-wrap items-start gap-6">
            <div className="min-w-[220px]">
              <div className="flex items-center gap-2.5">
                <ShieldMark size={28} />
                <span className="font-extrabold text-white">GuardRailPay</span>
              </div>
              <p className="mt-2 max-w-xs text-[13px] leading-relaxed text-slate-400">
                The non-custodial USDG firewall for AI agents on Robinhood Chain. Testnet demo — MockUSDG has no
                monetary value.
              </p>
            </div>
            <nav className="grid grid-cols-2 gap-x-10 gap-y-2 text-sm sm:grid-cols-3" aria-label="Footer">
              <a href={SECURITY_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-300 hover:text-[#00c805]">
                SECURITY.md ↗
              </a>
              <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-300 hover:text-[#00c805]">
                MIT License ↗
              </a>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-300 hover:text-[#00c805]">
                GitHub ↗
              </a>
              <a href={addrUrl(VAULT)} target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-300 hover:text-[#00c805]">
                Blockscout Vault ↗
              </a>
              <a href={addrUrl(MOCK_USDG)} target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-300 hover:text-[#00c805]">
                Blockscout MockUSDG ↗
              </a>
              <button onClick={() => goTo('sim', '#proof')} className="text-left font-semibold text-slate-300 hover:text-[#00c805]">
                Live proof
              </button>
            </nav>
          </div>
          <p className="mt-6 text-[12px] text-slate-500">
            Built by DevFaysal · Robinhood Chain Testnet (46630) · Vault <span className="font-mono">{shortAddr(VAULT)}</span>
          </p>
        </footer>
      </main>

      {/* connect wallet modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Connect wallet">
          <div className="modal-in card max-h-[92vh] w-full max-w-md overflow-y-auto rounded-b-none p-6 sm:rounded-2xl">
            <div className="flex items-center gap-3">
              <ShieldMark size={30} />
              <div>
                <h2 className="text-lg font-extrabold text-white">Connect Wallet</h2>
                <p className="text-[12px] text-slate-400">Robinhood Chain Testnet (46630) is added automatically.</p>
              </div>
              <button onClick={() => setModalOpen(false)} aria-label="Close" className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]">
                ✕
              </button>
            </div>

            {discovered.length > 0 || legacyProvider() ? (
              <div className="mt-5 space-y-2">
                {discovered.map((w) => (
                  <button
                    key={w.uuid}
                    onClick={() => void connectWith(w.provider, w.name, w.rdns)}
                    disabled={connecting !== null}
                    className="btn btn-secondary w-full !justify-start !py-3"
                  >
                    {w.icon ? <img src={w.icon} alt="" className="h-6 w-6 rounded" /> : <span className="flex h-6 w-6 items-center justify-center rounded bg-white/10 text-xs">◈</span>}
                    <span>{connecting === w.name ? `Connecting to ${w.name}…` : w.name}</span>
                    <span className="ml-auto text-slate-500">→</span>
                  </button>
                ))}
                {discovered.length === 0 && legacyProvider() && (
                  <button
                    onClick={() => void connectWith(legacyProvider()!, 'Browser wallet')}
                    disabled={connecting !== null}
                    className="btn btn-secondary w-full !justify-start !py-3"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded bg-white/10 text-xs">◈</span>
                    <span>{connecting === 'Browser wallet' ? 'Connecting…' : 'Browser wallet (injected)'}</span>
                    <span className="ml-auto text-slate-500">→</span>
                  </button>
                )}
              </div>
            ) : (
              <p className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3 text-sm text-amber-200">
                No wallet was detected in this browser. Open GuardRailPay inside a wallet app, or copy the URL into
                your wallet browser:
              </p>
            )}

            <div className="mt-5 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">On mobile</div>
              <a href={METAMASK_DEEP_LINK} target="_blank" rel="noopener noreferrer" className="btn btn-secondary w-full !justify-start !py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded bg-orange-500/20 text-xs text-orange-300">🦊</span>
                Open in MetaMask Mobile
                <span className="ml-auto text-slate-500">↗</span>
              </a>
              <a href={COINBASE_DEEP_LINK} target="_blank" rel="noopener noreferrer" className="btn btn-secondary w-full !justify-start !py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded bg-blue-500/20 text-xs text-blue-300">◎</span>
                Open in Coinbase Wallet
                <span className="ml-auto text-slate-500">↗</span>
              </a>
              <button onClick={() => void copyDappUrl()} className="btn btn-secondary w-full !justify-start !py-3">
                <span className="flex h-6 w-6 items-center justify-center rounded bg-white/10 text-xs">⧉</span>
                Copy dApp URL
                <span className="ml-auto text-slate-500">Rabby · Trust · OKX</span>
              </button>
              <button
                onClick={() => {
                  setModalOpen(false);
                  setTab('sim');
                  pushToast('info', 'Live RPC Simulation Mode', 'No wallet needed — every simulator button runs against live Chain 46630 state.');
                }}
                className="btn btn-primary w-full !py-3"
              >
                Continue in Live RPC Simulation Mode
              </button>
            </div>
            <p className="mt-4 text-center text-[12px] text-slate-500">Testnet only. GuardRailPay never asks for your seed phrase or private key.</p>
          </div>
        </div>
      )}

      {/* toasts */}
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-[380px]" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-in pointer-events-auto rounded-xl border p-3.5 shadow-2xl backdrop-blur ${
              t.kind === 'success'
                ? 'border-emerald-500/50 bg-[#0b1a12]/95'
                : t.kind === 'blocked'
                  ? 'border-red-500/50 bg-[#1a0b0b]/95'
                  : 'border-white/15 bg-[#0e131b]/95'
            }`}
          >
            <div className="flex items-start gap-2">
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold ${t.kind === 'success' ? 'bg-emerald-500/20 text-emerald-300' : t.kind === 'blocked' ? 'bg-red-500/20 text-red-300' : 'bg-white/10 text-slate-300'}`}>
                {t.kind === 'success' ? '✓' : t.kind === 'blocked' ? '✕' : '•'}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-white">{t.title}</div>
                <p className="mt-0.5 text-[13px] leading-relaxed text-slate-300">{t.copy}</p>
                {t.hash && (
                  <ExtLink href={txUrl(t.hash)} className="mt-1 inline-block font-mono text-[11px]">
                    View on explorer ↗
                  </ExtLink>
                )}
              </div>
              <button onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))} aria-label="Dismiss" className="text-slate-500 hover:text-white">
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
