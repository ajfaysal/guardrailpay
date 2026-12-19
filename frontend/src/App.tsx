import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createWalletClient,
  custom,
  http,
  encodeFunctionData,
  formatEther,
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
  EXPLORER,
  REPO_URL,
  fmt,
  parseUsdg,
  shortAddr,
  txUrl,
  addrUrl,
  VIOLATIONS,
  violationCopy,
  decodeRevert,
  PROOF_TXS,
} from './lib/chain';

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

/* ---------------- small components ---------------- */

function ShieldMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0b1220" stroke="#1e293b" />
      <path d="M16 5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V8l8-3z" fill="none" stroke="#34d399" strokeWidth="2" />
      <path d="M11.5 15.5h9M11.5 19h6" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' }) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-800/80 text-slate-300 border-slate-700',
    green: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/40',
    red: 'bg-red-500/10 text-red-300 border-red-500/40',
    amber: 'bg-amber-500/10 text-amber-300 border-amber-500/40',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide ${tones[tone]}`}>
      {children}
    </span>
  );
}

function Card({ title, sub, children, id }: { title: string; sub?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="rise-in rounded-2xl border border-slate-800 bg-slate-900/60 p-5 shadow-[0_10px_40px_rgba(0,0,0,0.35)] sm:p-6">
      <h3 className="text-lg font-bold text-white">{title}</h3>
      {sub && <p className="mt-1 text-sm leading-relaxed text-slate-400">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${accent ? 'text-emerald-300' : 'text-white'}`}>{value}</div>
    </div>
  );
}

function Btn({
  children,
  onClick,
  disabled,
  variant = 'primary',
  className = '',
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'danger' | 'ghost' | 'amber';
  className?: string;
}) {
  const styles: Record<string, string> = {
    primary: 'bg-emerald-500 text-emerald-950 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-400',
    danger: 'bg-red-500 text-white hover:bg-red-400 disabled:bg-slate-700 disabled:text-slate-400',
    amber: 'bg-amber-400 text-amber-950 hover:bg-amber-300 disabled:bg-slate-700 disabled:text-slate-400',
    ghost: 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 disabled:opacity-50',
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-bold transition active:scale-[0.98] disabled:cursor-not-allowed ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

function ExtLink({ href, children, className = '' }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`font-semibold text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200 ${className}`}>
      {children}
    </a>
  );
}

/* ---------------- app ---------------- */

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [owner, setOwner] = useState<Address | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);

  const [agentAccount, setAgentAccount] = useState<PrivateKeyAccount | null>(null);

  const [demo, setDemo] = useState<ChainState>({});
  const [mine, setMine] = useState<ChainState>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  // form state
  const [depositAmt, setDepositAmt] = useState('1000');
  const [withdrawAmt, setWithdrawAmt] = useState('');
  const [maxPerTx, setMaxPerTx] = useState('25');
  const [dailyCap, setDailyCap] = useState('100');
  const [expiryDays, setExpiryDays] = useState('7');
  const [guardianInput, setGuardianInput] = useState('');
  const [customTarget, setCustomTarget] = useState('');
  const [useCloud, setUseCloud] = useState(true);
  const [useRwa, setUseRwa] = useState(true);
  const [customTargets, setCustomTargets] = useState<Address[]>([]);
  const [ackCancel, setAckCancel] = useState(false);
  const [signedMode, setSignedMode] = useState(false);

  const logId = useRef(0);
  const pushLog = useCallback((kind: LogEntry['kind'], title: string, copy: string, hash?: string) => {
    logId.current += 1;
    setLog((prev) =>
      [{ id: logId.current, kind, title, copy, hash, time: new Date().toLocaleTimeString() }, ...prev].slice(0, 30),
    );
  }, []);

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

  /* wallet connect */
  const connect = useCallback(async () => {
    setConnectError(null);
    const eth = (window as unknown as { ethereum?: unknown }).ethereum;
    if (!eth) {
      setConnectError('No wallet detected. Install MetaMask (or open this page in a wallet browser), then connect.');
      return;
    }
    try {
      const wc = createWalletClient({ chain: robinhoodTestnet, transport: custom(eth as never) });
      const [addr] = await wc.requestAddresses();
      const cid = await wc.getChainId();
      setOwner(addr);
      setWalletChainId(cid);
      setWalletClient(wc);
      if (cid !== robinhoodTestnet.id) {
        try {
          await wc.switchChain({ id: robinhoodTestnet.id });
          setWalletChainId(robinhoodTestnet.id);
        } catch {
          await wc.addChain({ chain: robinhoodTestnet });
          await wc.switchChain({ id: robinhoodTestnet.id });
          setWalletChainId(robinhoodTestnet.id);
        }
      }
      pushLog('success', 'Wallet connected', `Owner ${shortAddr(addr)} is on Robinhood Chain Testnet (46630).`);
    } catch (e) {
      setConnectError(decodeRevert(e).copy);
    }
  }, [pushLog]);

  useEffect(() => {
    const eth = (window as unknown as { ethereum?: { on?: (ev: string, fn: (...a: never[]) => void) => void } }).ethereum;
    if (!eth?.on) return;
    eth.on('accountsChanged', ((accounts: string[]) => {
      setOwner(accounts.length ? (accounts[0] as Address) : null);
    }) as never);
    eth.on('chainChanged', ((cid: string) => setWalletChainId(parseInt(cid, 16))) as never);
  }, []);

  /* chain reads */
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

  /* tx helpers */
  const ownerWrite = useCallback(
    async (label: string, fn: (wc: WalletClient) => Promise<Hex>): Promise<Hex | null> => {
      if (!walletClient || !owner) {
        pushLog('info', 'Connect your wallet first', 'Owner actions need a connected wallet on Robinhood Chain Testnet.');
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
        const d = decodeRevert(e);
        pushLog('blocked', label, d.copy);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [walletClient, owner, pushLog, refresh],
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
        // decode the exact revert reason via a fresh simulation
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

  /* actions */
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
      pushLog('info', 'Guardian address invalid', 'Paste a valid 0x address for the pause-only guardian.');
      return;
    }
    void ownerWrite('Set guardian', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setGuardian', args: [guardianInput as Address], account: owner!, chain: robinhoodTestnet }),
    );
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

  const honestPay = async () => {
    if (!agentAccount || !owner) return;
    if (signedMode) {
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
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, CLOUD_API, parseUsdg('10')] });
    await agentSend('Honest agent $10 to CloudAPI', data, 'Payment confirmed onchain. Vault balance and rolling allowance updated.');
  };

  const drainPay = () => {
    if (!owner) return;
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, CLOUD_API, parseUsdg('500')] });
    void agentSend('Prompt-injection drain $500', data, 'Unexpected: drain succeeded.');
  };

  const offListPay = () => {
    if (!owner) return;
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, STRANGER, parseUsdg('5')] });
    void agentSend('Off-allowlist payment $5', data, 'Unexpected: off-allowlist payment succeeded.');
  };

  const frozenPay = () => {
    if (!owner) return;
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [owner, CLOUD_API, parseUsdg('5')] });
    void agentSend('Valid $5 while frozen', data, 'Payment succeeded (vault was not frozen).');
  };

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

  /* 60-second autopilot demo */
  const runDemo = async () => {
    if (!owner || !agentAccount || demoRunning) return;
    setDemoRunning(true);
    try {
      pushLog('info', '60-second demo started', 'Autopilot runs the full honest-vs-rogue sequence onchain. Watch each proof land below.');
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
      await honestPay();
      drainPay();
      await new Promise((r) => setTimeout(r, 1500));
      offListPay();
      await new Promise((r) => setTimeout(r, 1500));
      await pause();
      frozenPay();
      await new Promise((r) => setTimeout(r, 1500));
      s = await readState(owner, agentAccount.address);
      if ((s.vaultBalance ?? 0n) > 0n) await withdraw(s.vaultBalance!);
      await unpause();
      pushLog('success', 'Demo complete', 'Honest payment passed, both attacks reverted onchain, freeze held, and the owner withdrew while frozen. Re-run any step manually below.');
    } finally {
      setDemoRunning(false);
      await refresh();
    }
  };

  const wrongChain = owner !== null && walletChainId !== null && walletChainId !== robinhoodTestnet.id;
  const policy = mine.policy ?? ZERO_POLICY;
  const expiryDate = policy.expiry > 0n ? new Date(Number(policy.expiry) * 1000).toLocaleDateString() : '—';

  const scenarioBadge = (key: string, amount: string) => {
    const c = mine.checks?.[key];
    if (!owner) return <Badge>Connect wallet for live pre-flight</Badge>;
    if (!c) return <Badge>Checking policy…</Badge>;
    if (c.ok) return <Badge tone="green">Pre-flight: allowed</Badge>;
    return <Badge tone="red">Pre-flight: {VIOLATIONS[c.violation]}</Badge>;
  };

  const navLinks = [
    ['Live proof', '#proof'],
    ['Console', '#console'],
    ['Simulator', '#simulator'],
    ['Kill-switch', '#killswitch'],
    ['How it works', '#how'],
    ['Roadmap', '#roadmap'],
  ] as const;

  return (
    <div className="min-h-screen">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#070d1a]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <ShieldMark />
          <div className="min-w-0">
            <div className="truncate text-base font-extrabold tracking-tight text-white">GuardRailPay</div>
            <div className="hidden text-[11px] text-slate-400 sm:block">USDG spending firewall for AI agents</div>
          </div>
          <nav className="ml-auto hidden items-center gap-5 text-sm font-semibold text-slate-300 lg:flex">
            {navLinks.map(([label, href]) => (
              <a key={href} href={href} className="hover:text-emerald-300">{label}</a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 lg:ml-0">
            {owner ? (
              <Badge tone={wrongChain ? 'red' : 'green'}>
                <span className="live-dot inline-block h-2 w-2 rounded-full bg-current" />
                {shortAddr(owner)}
              </Badge>
            ) : (
              <Btn onClick={() => void connect()} className="!min-h-[40px] !px-3.5 !py-2 text-[13px]">
                Connect wallet
              </Btn>
            )}
            <button
              aria-label="Open menu"
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-xl text-slate-200 lg:hidden"
            >
              ☰
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="border-t border-slate-800 px-4 py-3 lg:hidden">
            <div className="grid gap-1">
              {navLinks.map(([label, href]) => (
                <a key={href} href={href} onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800">
                  {label}
                </a>
              ))}
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="rounded-lg px-3 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-slate-800">
                GitHub repository ↗
              </a>
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20">
        {/* hero */}
        <section className="py-10 sm:py-14">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green"><span className="live-dot inline-block h-2 w-2 rounded-full bg-emerald-300" /> Live on Robinhood Chain Testnet · 46630</Badge>
            <Badge>81/81 tests · 100% coverage</Badge>
            <Badge>Slither clean</Badge>
            <Badge>Contracts verified</Badge>
          </div>
          <h1 className="mt-5 max-w-3xl text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl">
            The non-custodial USDG spending firewall for AI agents.
          </h1>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Give an AI agent a budget, not your wallet. GuardRailPay enforces hard onchain velocity caps, merchant
            allowlists and an instant kill-switch — so agents can automate bills, APIs and RWA DCA without ever
            risking a wallet drain. Every rule below is enforced by the contract, live on testnet.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {!owner ? (
              <Btn onClick={() => void connect()}>Connect wallet / Switch to Robinhood Chain Testnet</Btn>
            ) : (
              <Btn onClick={() => void runDemo()} disabled={demoRunning || wrongChain}>
                {demoRunning ? 'Demo running…' : '▶ Run the 60-second demo'}
              </Btn>
            )}
            <a href="#proof" className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-bold text-slate-100 hover:bg-slate-700">
              See the live onchain proof
            </a>
          </div>
          {connectError && <p className="mt-3 max-w-xl rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">{connectError}</p>}
          {wrongChain && (
            <p className="mt-3 max-w-xl rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              Your wallet is on the wrong network.{' '}
              <button className="font-bold underline" onClick={() => void connect()}>Switch to Robinhood Chain Testnet (46630)</button>
            </p>
          )}
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Vault contract" value={shortAddr(VAULT)} />
            <Stat label="Chain block" value={demo.blockNumber ? `#${demo.blockNumber.toLocaleString()}` : '—'} accent />
            <Stat label="Demo vault balance" value={`$${fmt(demo.vaultBalance)}`} />
            <Stat label="CloudAPI received" value={`$${fmt(demo.cloudApiBalance)}`} />
          </div>
        </section>

        {/* proof mode */}
        <div className="grid gap-5">
          <Card
            id="proof"
            title="Verified Onchain Proof — no wallet needed"
            sub="This panel reads live state from Robinhood Chain Testnet right now. The timeline links to six real transactions from the verified proof run: honest payment, two blocked attacks, freeze, blocked payment while frozen, and owner withdrawal while frozen."
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Demo owner vault" value={`$${fmt(demo.vaultBalance)} mUSDG`} />
              <Stat label="Vault status" value={demo.paused === undefined ? '—' : demo.paused ? 'Frozen' : 'Active'} accent={!demo.paused} />
              <Stat label="Demo agent caps" value={demo.policy ? `$${fmt(demo.policy.maxPerTx)} / $${fmt(demo.policy.dailyCap)}` : '—'} />
              <Stat label="24h allowance left" value={`$${fmt(demo.remaining)}`} />
            </div>
            <ol className="mt-5 space-y-3">
              {PROOF_TXS.map((t, i) => (
                <li key={t.hash} className="flex gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold ${t.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'}`}>
                    {i + 1}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white">{t.step}</div>
                    <div className={`text-sm ${t.ok ? 'text-emerald-300' : 'text-red-300'}`}>{t.outcome}</div>
                    <ExtLink href={txUrl(t.hash)} className="break-all font-mono text-[11px]">
                      {t.hash} ↗
                    </ExtLink>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-sm text-slate-400">
              Contracts:{' '}
              <ExtLink href={addrUrl(VAULT)}>AgentPolicyVault ↗</ExtLink> ·{' '}
              <ExtLink href={addrUrl(MOCK_USDG)}>MockUSDG ↗</ExtLink> — both source-verified on the explorer.
            </p>
          </Card>

          {/* console */}
          <div id="console" className="scroll-mt-24">
            <h2 className="text-2xl font-extrabold text-white">Interactive console</h2>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-400">
              Connect a wallet, fund the vault with test mUSDG, set the agent's rails, then try to break them. The
              agent acts through a browser-local session key — exactly how an autonomous agent would spend inside its
              policy, with no wallet popup per payment.
            </p>
          </div>

          <Card title="1 · Vault & funding" sub="Mint free test mUSDG, deposit into your vault, withdraw any time — withdrawals keep working even while the vault is frozen.">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Wallet mUSDG" value={`$${fmt(mine.walletBalance)}`} />
              <Stat label="Vault balance" value={`$${fmt(mine.vaultBalance)}`} accent />
              <Stat label="Vault status" value={!owner ? '—' : mine.paused ? 'Frozen' : 'Active'} />
              <Stat label="Agent gas (ETH)" value={mine.agentGas !== undefined ? Number(formatEther(mine.agentGas)).toFixed(4) : '—'} />
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <Btn onClick={() => void mint()} disabled={!owner || busy !== null}>Mint test mUSDG (10,000)</Btn>
              <label className="text-sm text-slate-300">
                Deposit amount
                <input value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} inputMode="decimal" className="mt-1 block w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400" />
              </label>
              <Btn onClick={() => void deposit()} disabled={!owner || busy !== null}>Approve + deposit</Btn>
              <label className="text-sm text-slate-300">
                Withdraw amount
                <input value={withdrawAmt} onChange={(e) => setWithdrawAmt(e.target.value)} placeholder="e.g. 990" inputMode="decimal" className="mt-1 block w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400" />
              </label>
              <Btn variant="ghost" onClick={() => void withdraw(parseUsdg(withdrawAmt || '0'))} disabled={!owner || busy !== null || !withdrawAmt}>
                Withdraw (works while paused)
              </Btn>
            </div>
            {busy && <p className="mt-3 text-sm text-amber-300">Working: {busy}…</p>}
          </Card>

          <Card title="2 · Policy builder — set the agent's rails" sub="Per-transaction cap, rolling 24h velocity cap (continuous token bucket — no window-boundary doubling), merchant allowlist, session expiry and a pause-only guardian. Limit increases are timelocked 24h; decreases and freezes are instant.">
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Agent session key (this browser)</div>
                  <div className="font-mono text-sm text-white">{agentAccount ? shortAddr(agentAccount.address) : '…'}</div>
                </div>
                <div className="ml-auto flex flex-wrap gap-2">
                  <Btn variant="ghost" onClick={() => void fundAgentGas()} disabled={!owner || busy !== null}>Fund agent gas</Btn>
                  <Btn variant="ghost" onClick={regenerateAgent}>New agent key</Btn>
                </div>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                The session key lives only in this browser and can only spend inside the policy you set — the vault
                contract rejects anything outside it. It needs a little testnet ETH for gas.
              </p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="text-sm text-slate-300">
                Max per transaction (mUSDG)
                <input value={maxPerTx} onChange={(e) => setMaxPerTx(e.target.value)} inputMode="decimal" className="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400" />
              </label>
              <label className="text-sm text-slate-300">
                Rolling 24h cap (mUSDG)
                <input value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} inputMode="decimal" className="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400" />
              </label>
              <label className="text-sm text-slate-300">
                Session expiry (days)
                <input value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} inputMode="numeric" className="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-emerald-400" />
              </label>
            </div>

            <div className="mt-4">
              <div className="text-sm font-semibold text-slate-200">Allowlist (only these recipients can ever be paid)</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={() => setUseCloud((v) => !v)} className={`min-h-[40px] rounded-full border px-3.5 py-2 text-sm font-bold ${useCloud ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 bg-slate-800 text-slate-400'}`}>
                  CloudAPI {useCloud ? '✓' : ''}
                </button>
                <button onClick={() => setUseRwa((v) => !v)} className={`min-h-[40px] rounded-full border px-3.5 py-2 text-sm font-bold ${useRwa ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 bg-slate-800 text-slate-400'}`}>
                  RWA-DCA {useRwa ? '✓' : ''}
                </button>
                {customTargets.map((t) => (
                  <span key={t} className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-emerald-400 bg-emerald-500/15 px-3.5 py-2 font-mono text-sm font-bold text-emerald-200">
                    {shortAddr(t)}
                    <button aria-label={`Remove ${t}`} onClick={() => setCustomTargets((prev) => prev.filter((x) => x !== t))} className="text-red-300">×</button>
                  </span>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <input value={customTarget} onChange={(e) => setCustomTarget(e.target.value)} placeholder="Custom target 0x…" className="min-w-[220px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-emerald-400" />
                <Btn
                  variant="ghost"
                  onClick={() => {
                    if (isAddress(customTarget)) {
                      setCustomTargets((prev) => [...new Set([...prev, customTarget as Address])]);
                      setCustomTarget('');
                    } else {
                      pushLog('info', 'Invalid address', 'Paste a valid 0x address to add a custom allowlist target.');
                    }
                  }}
                >
                  Add target
                </Btn>
              </div>
            </div>

            {policy.active && (
              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="green">Policy active</Badge>
                  <span className="text-sm text-slate-300">
                    ${fmt(policy.maxPerTx)}/tx · ${fmt(policy.dailyCap)} rolling 24h · expires {expiryDate}
                  </span>
                  <span className="ml-auto text-sm font-bold text-emerald-300">Allowance left: ${fmt(mine.remaining)}</span>
                </div>
                <div className="mt-3 grid gap-2 text-sm">
                  {[CLOUD_API, RWA_DCA, ...customTargets].map((t) => {
                    const allowedNow = mine.allowed?.[t];
                    const pendAt = mine.pendingTargets?.[t] ?? 0n;
                    const ready = pendAt > 0n && pendAt <= BigInt(Math.floor(Date.now() / 1000));
                    return (
                      <div key={t} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 px-3 py-2">
                        <span className="font-mono text-xs text-slate-300">{t === CLOUD_API ? 'CloudAPI' : t === RWA_DCA ? 'RWA-DCA' : shortAddr(t)}</span>
                        {allowedNow ? <Badge tone="green">Allowed</Badge> : pendAt > 0n ? <Badge tone="amber">{ready ? 'Activation ready' : 'Timelock pending'}</Badge> : <Badge tone="red">Not allowed</Badge>}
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
                <p className="mt-2 text-xs text-slate-500">Removing a target takes effect instantly and also cancels any pending activation for it. Adding a target to a live agent is timelocked 24h.</p>
              </div>
            )}

            {mine.pending?.exists && (
              <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <div className="text-sm font-bold text-amber-200">Pending timelocked increase</div>
                <p className="mt-1 text-sm text-amber-100/90">
                  New caps ${fmt(mine.pending.maxPerTx)}/tx · ${fmt(mine.pending.dailyCap)}/24h become executable at{' '}
                  {new Date(Number(mine.pending.effectiveAt) * 1000).toLocaleString()}.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Btn variant="amber" onClick={() => void executeIncrease()} disabled={busy !== null}>Execute increase</Btn>
                  <Btn variant="ghost" onClick={() => void cancelIncrease()} disabled={busy !== null}>Cancel increase</Btn>
                </div>
              </div>
            )}

            {needsCancelAck && (
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100">
                <input type="checkbox" checked={ackCancel} onChange={(e) => setAckCancel(e.target.checked)} className="mt-0.5 h-5 w-5 accent-red-400" />
                <span>
                  <strong>Warning:</strong> a timelocked cap increase is pending, and this update does not raise caps —
                  submitting it will <strong>cancel the pending increase</strong> onchain. I understand and want to proceed.
                </span>
              </label>
            )}

            <div className="mt-4 flex flex-wrap items-end gap-3">
              <Btn onClick={() => void register()} disabled={!owner || busy !== null || selectedTargets.length === 0}>
                {policy.active ? 'Update policy' : 'Register agent policy'}
              </Btn>
              <label className="text-sm text-slate-300">
                Guardian (pause-only, optional)
                <input value={guardianInput} onChange={(e) => setGuardianInput(e.target.value)} placeholder={mine.guardian && mine.guardian !== '0x0000000000000000000000000000000000000000' ? shortAddr(mine.guardian) : '0x…'} className="mt-1 block w-56 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm text-white outline-none focus:border-emerald-400" />
              </label>
              <Btn variant="ghost" onClick={setGuardian} disabled={!owner || busy !== null}>Set guardian</Btn>
            </div>
            {mine.guardian && mine.guardian !== '0x0000000000000000000000000000000000000000' && (
              <p className="mt-2 text-xs text-slate-500">Current guardian: <span className="font-mono">{mine.guardian}</span> (can freeze agent spending, can never move funds)</p>
            )}
          </Card>

          <Card
            id="simulator"
            title="3 · Honest vs rogue agent simulator"
            sub="Each action is pre-flighted live against the onchain checkPolicy view, then sent as a real transaction. Blocked attacks revert onchain — open the explorer link to see the revert yourself. $0 is ever lost on a blocked attempt."
          >
            <label className="mb-4 flex cursor-pointer items-center gap-3 text-sm text-slate-200">
              <input type="checkbox" checked={signedMode} onChange={(e) => setSignedMode(e.target.checked)} className="h-5 w-5 accent-emerald-400" />
              Honest payment via EIP-712 signed intent (agentPayWithSignature) instead of direct agentPay
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                <div className="text-sm font-bold text-white">Honest agent · $10 API payment</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">Inside every rail: under the $25 cap, CloudAPI is allowlisted. Should settle instantly.</p>
                <div className="mt-3">{scenarioBadge('honest', '10')}</div>
                <Btn className="mt-3 w-full" onClick={() => void honestPay()} disabled={!owner || busy !== null}>Run honest agent ($10)</Btn>
              </div>
              <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
                <div className="text-sm font-bold text-white">Prompt-injection drain · $500</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">A hijacked agent tries to drain the vault in one shot. The per-transaction cap must stop it.</p>
                <div className="mt-3">{scenarioBadge('drain', '500')}</div>
                <Btn variant="danger" className="mt-3 w-full" onClick={drainPay} disabled={!owner || busy !== null}>Simulate $500 drain</Btn>
              </div>
              <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
                <div className="text-sm font-bold text-white">Off-allowlist payment · $5</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">A small payment to an attacker address that was never allowlisted. Size does not matter — the list does.</p>
                <div className="mt-3">{scenarioBadge('offList', '5')}</div>
                <Btn variant="danger" className="mt-3 w-full" onClick={offListPay} disabled={!owner || busy !== null}>Simulate off-allowlist</Btn>
              </div>
            </div>
            {owner && mine.checks && (
              <p className="mt-3 text-xs text-slate-500">
                Live pre-flight detail — honest: {violationCopy(mine.checks.honest.violation)} Drain: {violationCopy(mine.checks.drain.violation, parseUsdg('500'), policy.maxPerTx)} Off-list: {violationCopy(mine.checks.offList.violation)}
              </p>
            )}
          </Card>

          <Card
            id="killswitch"
            title="4 · Emergency kill-switch"
            sub="One tap freezes all agent spending instantly — the owner or the pause-only guardian can pull it. Owner withdrawals keep working while frozen, so funds can never be trapped."
          >
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={mine.paused ? 'red' : 'green'}>{!owner ? 'Connect wallet' : mine.paused ? 'Vault frozen' : 'Vault active'}</Badge>
              <Btn variant="danger" onClick={() => void pause()} disabled={!owner || busy !== null || mine.paused}>1-click emergency freeze</Btn>
              <Btn variant="amber" onClick={() => void guardianPause()} disabled={!owner || busy !== null || mine.paused}>Guardian pause</Btn>
              <Btn variant="ghost" onClick={() => void unpause()} disabled={!owner || busy !== null || !mine.paused}>Unpause</Btn>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="text-sm font-bold text-white">Test: valid $5 while frozen</div>
                <p className="mt-1 text-xs text-slate-400">Freeze first, then send a payment that would normally pass. It must revert with OwnerPaused.</p>
                <div className="mt-3">{scenarioBadge('frozen', '5')}</div>
                <Btn variant="danger" className="mt-3" onClick={frozenPay} disabled={!owner || busy !== null}>Send $5 test payment</Btn>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="text-sm font-bold text-white">Prove zero fund lock</div>
                <p className="mt-1 text-xs text-slate-400">Withdraw the full vault balance while frozen. The owner exit is never paused.</p>
                <Btn className="mt-3" onClick={() => void withdraw(mine.vaultBalance ?? 0n)} disabled={!owner || busy !== null || !mine.vaultBalance}>
                  Owner withdraw all (${fmt(mine.vaultBalance)})
                </Btn>
              </div>
            </div>
          </Card>

          {/* activity log */}
          <Card title="Activity" sub="Every action above lands here with its onchain proof link. Blocked attacks show the exact contract error the chain returned.">
            {log.length === 0 ? (
              <p className="text-sm text-slate-500">No activity yet — connect a wallet and run the 60-second demo, or use the panels above.</p>
            ) : (
              <ul className="space-y-2.5">
                {log.map((e) => (
                  <li key={e.id} className={`rounded-xl border p-3.5 ${e.kind === 'success' ? 'border-emerald-500/30 bg-emerald-500/5' : e.kind === 'blocked' ? 'border-red-500/40 bg-red-500/10' : 'border-slate-800 bg-slate-950/50'}`}>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className={`text-sm font-bold ${e.kind === 'blocked' ? 'text-red-200' : 'text-white'}`}>{e.title}</span>
                      <span className="ml-auto text-[11px] text-slate-500">{e.time}</span>
                    </div>
                    <p className="mt-0.5 text-sm text-slate-300">{e.copy}</p>
                    {e.hash && (
                      <ExtLink href={txUrl(e.hash)} className="mt-1 inline-block break-all font-mono text-[11px]">
                        View transaction ↗
                      </ExtLink>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* how it works */}
          <Card id="how" title="How GuardRailPay works" sub="Built for retail users who want automation without custody risk — and for the agents that serve them.">
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                {
                  h: 'Zero smart-account migration',
                  b: 'Works today with any EOA, embedded wallet or smart account via EIP-712 signed intents and ERC-1271 — no new bundler or account-abstraction stack to adopt.',
                },
                {
                  h: 'Financial-risk invariants',
                  b: 'Not coarse “can call transfer” session keys: continuous bounds — per-transaction cap, rolling 24h velocity cap, strict target allowlist, timelocked limit increases, instant guardian pause, guaranteed owner withdrawal.',
                },
                {
                  h: 'Native to Robinhood Chain + USDG',
                  b: 'Designed around Robinhood Chain’s retail and RWA finance thesis and USDG payments, with zero-jargon consumer UX and verifiable onchain security proofs (invariants + Slither).',
                },
              ].map((c) => (
                <div key={c.h} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                  <div className="text-sm font-bold text-emerald-300">{c.h}</div>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{c.b}</p>
                </div>
              ))}
            </div>
            <div className="mt-5 grid gap-3 text-sm leading-relaxed text-slate-300 sm:grid-cols-2">
              <p>
                <strong className="text-white">The rolling cap cannot be doubled.</strong> The 24h limit is a continuous
                token bucket, not a fixed window — spending at 23:59 and again at 00:01 gains nothing. A formal
                invariant proves spend in any window stays within the cap plus its linear refill.
              </p>
              <p>
                <strong className="text-white">Increases wait, decreases don’t.</strong> Raising caps or adding targets
                takes 24h and can be cancelled; lowering caps, removing targets and freezing are instant. A compromised
                agent key is bounded by the rails; a compromised owner key is out of scope by design — the owner can
                always withdraw, and the threat model is documented openly in SECURITY.md.
              </p>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Badge tone="green">81/81 tests pass</Badge>
              <Badge tone="green">100% line / branch coverage</Badge>
              <Badge tone="green">Rolling-window invariant</Badge>
              <Badge tone="green">Slither clean (triaged)</Badge>
              <Badge>Source-verified contracts</Badge>
              <Badge>Open source</Badge>
            </div>
            <p className="mt-4 text-sm text-slate-400">
              Source, tests and the full security model:{' '}
              <ExtLink href={REPO_URL}>github.com/ajfaysal/guardrailpay ↗</ExtLink>
            </p>
          </Card>

          {/* roadmap */}
          <Card id="roadmap" title="Roadmap" sub="Three milestones from testnet proof to real adoption.">
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                {
                  h: 'M1 · Mainnet & audit',
                  b: 'Deploy the audited vault on Robinhood Chain Mainnet with native USDG, complete external security review, and publish an open-source TypeScript SDK for LangChain / MCP agents.',
                },
                {
                  h: 'M2 · x402 middleware & gasless UX',
                  b: 'Ship an x402-compatible HTTP 402 payment adapter using GuardRailPay EIP-712 signatures plus gasless sponsorship, so retail users pay zero gas.',
                },
                {
                  h: 'M3 · Adoption pilot',
                  b: 'Onboard pilot API and commerce merchants plus active funded vaults for recurring USDG bills and automated RWA DCA.',
                },
              ].map((c) => (
                <div key={c.h} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                  <div className="text-sm font-bold text-white">{c.h}</div>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{c.b}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <footer className="mt-12 border-t border-slate-800 pt-6 text-sm text-slate-500">
          <div className="flex flex-wrap items-center gap-3">
            <ShieldMark size={24} />
            <span>GuardRailPay by DevFaysal · Robinhood Chain Testnet (46630)</span>
            <span className="ml-auto flex gap-4">
              <ExtLink href={addrUrl(VAULT)}>Vault ↗</ExtLink>
              <ExtLink href={REPO_URL}>GitHub ↗</ExtLink>
              <ExtLink href={EXPLORER}>Explorer ↗</ExtLink>
            </span>
          </div>
          <p className="mt-3 text-xs leading-relaxed">
            Testnet demonstration with mock USDG. The agent session key generated in your browser is a demo key for
            this testnet vault only — never reuse browser-generated keys for real funds.
          </p>
        </footer>
      </main>
    </div>
  );
}
