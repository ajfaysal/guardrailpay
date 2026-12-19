import { useCallback, useEffect, useMemo, useState } from 'react';
import { isAddress, parseEther, type Address, type Hex } from 'viem';
import { mockUsdgAbi, vaultAbi } from '../lib/abi';
import {
  CLOUD_API,
  DEMO_AGENT,
  DEMO_OWNER,
  MOCK_USDG,
  RWA_DCA,
  VAULT,
  decodeRevert,
  fmt,
  fmtDate,
  fmtDateTime,
  fmtEth,
  isUserRejection,
  parseUsdg,
  publicClient,
  robinhoodTestnet,
  shortAddr,
} from '../lib/chain';
import { useWallet } from '../lib/wallet';
import { IconAlert, IconEye, IconKey, IconRefresh, IconShield, IconSnowflake, IconWallet } from '../components/icons';
import { AddressLine, AllowanceBar, Skeleton, Stat, Switch } from '../components/ui';

interface TargetStatus {
  address: Address;
  label: string;
  allowed: boolean;
  pendingEffectiveAt: bigint;
}

export default function Vault() {
  const { owner, setModalOpen, demo } = useWallet();
  return (
    <div className="mx-auto max-w-6xl px-5 pt-12 pb-4 sm:px-8 sm:pt-16">
      <h1 className="font-display text-3xl font-bold text-zinc-50 sm:text-4xl">Vault</h1>
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-300">
        Your USDG stays yours. The vault only lets your agent spend inside the policy you set — and you can freeze it
        or withdraw everything at any moment.
      </p>
      {owner ? <OwnerConsole /> : <DemoPreview key={demo.block?.toString() ?? 'loading'} />}
    </div>
  );
}

/* ---------------- disconnected: read-only demo preview ---------------- */

function DemoPreview() {
  const { demo, setModalOpen, navigate } = useWallet();
  const pol = demo.policy;
  return (
    <div className="mt-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.1] bg-white/[0.03] px-5 py-3.5">
        <p className="flex items-center gap-2 text-sm font-medium text-zinc-200">
          <IconEye size={16} className="text-zinc-400" />
          Viewing Demo Vault (Read-Only) — Connect Wallet to Manage Your Own Vault
        </p>
        <button type="button" onClick={() => setModalOpen(true)} className="btn btn-primary btn-sm">
          <IconWallet size={15} /> Connect Wallet
        </button>
      </div>

      <div className="card mt-6 p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="text-xs font-semibold tracking-[0.08em] text-zinc-400 uppercase">Demo vault balance</p>
            <p className="tnum mt-2 text-5xl font-bold tracking-tight text-zinc-50">
              {demo.vaultBalance !== undefined ? `$${fmt(demo.vaultBalance)}` : <Skeleton className="h-12 w-56" />}
              <span className="ml-2 text-lg font-medium text-zinc-400">mUSDG</span>
            </p>
            <p className="mt-2 text-sm text-zinc-400">Guarded by an active agent policy on Chain 46630.</p>
          </div>
          <span className={`badge ${demo.paused ? 'badge-rose' : 'badge-mint'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${demo.paused ? 'bg-rose-400' : 'bg-emerald-400'}`} />
            {demo.paused === undefined ? 'Loading…' : demo.paused ? 'Frozen' : 'Kill-switch armed'}
          </span>
        </div>

        <div className="mt-8 w-full">
          <AllowanceBar remaining={demo.remaining} cap={pol?.dailyCap} />
        </div>

        <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
          <Stat label="Per-transaction cap">{pol ? `$${fmt(pol.maxPerTx)}` : <Skeleton className="h-5 w-20" />}</Stat>
          <Stat label="Rolling 24h cap">{pol ? `$${fmt(pol.dailyCap)}` : <Skeleton className="h-5 w-20" />}</Stat>
          <Stat label="Session expires">{pol ? fmtDate(pol.expiry) : <Skeleton className="h-5 w-24" />}</Stat>
          <Stat label="Agent session">{pol?.active ? 'Active' : '—'}</Stat>
        </div>

        <div className="hairline-t mt-8 pt-6">
          <p className="label">Merchant allowlist</p>
          <div className="flex flex-wrap gap-2">
            <span className="badge badge-slate">
              CloudAPI <span className="font-mono text-zinc-400">{shortAddr(CLOUD_API)}</span>
            </span>
            <span className="badge badge-slate">
              RWA-DCA <span className="font-mono text-zinc-400">{shortAddr(RWA_DCA)}</span>
            </span>
          </div>
          <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
            <p className="flex items-center gap-2 text-zinc-400">
              Owner <AddressLine address={DEMO_OWNER} label="Demo owner" />
            </p>
            <p className="flex items-center gap-2 text-zinc-400">
              Agent <AddressLine address={DEMO_AGENT} label="Demo agent" />
            </p>
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={() => navigate('simulator')} className="btn btn-primary">
          Try the live firewall
        </button>
        <button type="button" onClick={() => setModalOpen(true)} className="btn btn-secondary">
          Create your own vault
        </button>
      </div>
    </div>
  );
}

/* ---------------- connected: owner console ---------------- */

function OwnerConsole() {
  const { owner, walletClient, agentAccount, mine, refreshMine, pushToast, regenerateAgent, navigate } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);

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
  const [targets, setTargets] = useState<TargetStatus[]>([]);

  const write = useCallback(
    async (label: string, fn: (wc: NonNullable<typeof walletClient>) => Promise<Hex>): Promise<boolean> => {
      if (!walletClient || !owner) return false;
      setBusy(label);
      try {
        const hash = await fn(walletClient);
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status === 'success') {
          pushToast('success', label, 'Confirmed onchain.', hash);
          await refreshMine();
          return true;
        }
        pushToast('blocked', label, 'Transaction reverted onchain.', hash);
        return false;
      } catch (e) {
        if (isUserRejection(e)) pushToast('info', label, 'Rejected in wallet — nothing was sent.');
        else pushToast('blocked', label, decodeRevert(e).copy);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [walletClient, owner, pushToast, refreshMine],
  );

  /* allowlist statuses for known targets */
  const knownTargets = useMemo(() => {
    const list: { address: Address; label: string }[] = [
      { address: CLOUD_API, label: 'CloudAPI' },
      { address: RWA_DCA, label: 'RWA-DCA' },
      ...customTargets.map((t) => ({ address: t, label: 'Custom merchant' })),
    ];
    return list;
  }, [customTargets]);

  useEffect(() => {
    if (!owner || !agentAccount) return;
    let cancelled = false;
    void (async () => {
      try {
        const rows = await Promise.all(
          knownTargets.map(async (t) => {
            const [allowed, pending] = await Promise.all([
              publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'isTargetAllowed', args: [owner, agentAccount.address, t.address] }) as Promise<boolean>,
              publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'pendingTargets', args: [owner, agentAccount.address, t.address] }) as Promise<readonly [bigint, bigint]>,
            ]);
            return { address: t.address, label: t.label, allowed, pendingEffectiveAt: pending[0] };
          }),
        );
        if (!cancelled) setTargets(rows);
      } catch {
        /* keep last */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [owner, agentAccount, knownTargets, mine.block]);

  const selectedTargets = useMemo<Address[]>(() => {
    const t: Address[] = [];
    if (useCloud) t.push(CLOUD_API);
    if (useRwa) t.push(RWA_DCA);
    t.push(...customTargets);
    return t;
  }, [useCloud, useRwa, customTargets]);

  const isNonIncrease = useMemo(() => {
    const cur = mine.policy;
    if (!cur?.active) return false;
    try {
      return parseUsdg(maxPerTx || '0') <= cur.maxPerTx && parseUsdg(dailyCap || '0') <= cur.dailyCap;
    } catch {
      return false;
    }
  }, [mine.policy, maxPerTx, dailyCap]);

  const needsCancelAck = Boolean(mine.pending?.exists && isNonIncrease);
  const pol = mine.policy;
  const pending = mine.pending;
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const pendingReady = Boolean(pending?.exists && pending.effectiveAt <= nowSec);

  const mint = () =>
    write('Mint test mUSDG', (wc) => wc.writeContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'faucet', account: owner!, chain: robinhoodTestnet }));

  const deposit = async () => {
    let amount: bigint;
    try {
      amount = parseUsdg(depositAmt || '0');
    } catch {
      pushToast('blocked', 'Invalid amount', 'Enter a valid mUSDG amount to deposit.');
      return;
    }
    if (amount === 0n) {
      pushToast('blocked', 'Invalid amount', 'Deposit amount must be greater than zero.');
      return;
    }
    const allowance = (await publicClient.readContract({
      address: MOCK_USDG,
      abi: mockUsdgAbi,
      functionName: 'allowance',
      args: [owner!, VAULT],
    })) as bigint;
    if (allowance < amount) {
      const ok = await write('Approve mUSDG', (wc) =>
        wc.writeContract({ address: MOCK_USDG, abi: mockUsdgAbi, functionName: 'approve', args: [VAULT, amount], account: owner!, chain: robinhoodTestnet }),
      );
      if (!ok) return;
    }
    await write(`Deposit $${fmt(amount)} mUSDG`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'deposit', args: [amount], account: owner!, chain: robinhoodTestnet }),
    );
  };

  const withdraw = async () => {
    let amount: bigint;
    try {
      amount = withdrawAmt.trim() === '' ? (mine.vaultBalance ?? 0n) : parseUsdg(withdrawAmt);
    } catch {
      pushToast('blocked', 'Invalid amount', 'Enter a valid mUSDG amount to withdraw.');
      return;
    }
    if (amount === 0n) {
      pushToast('blocked', 'Nothing to withdraw', 'Your vault balance is $0.00.');
      return;
    }
    await write(`Withdraw $${fmt(amount)} mUSDG`, (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'withdraw', args: [amount], account: owner!, chain: robinhoodTestnet }),
    );
    setWithdrawAmt('');
  };

  const fundAgentGas = () =>
    write('Fund agent gas (0.001 ETH)', (wc) =>
      wc.sendTransaction({ to: agentAccount!.address, value: parseEther('0.001'), account: owner!, chain: robinhoodTestnet }),
    );

  const register = async () => {
    if (!agentAccount) return;
    if (needsCancelAck && !ackCancel) {
      pushToast('info', 'Pending increase warning', 'A timelocked cap increase is pending. This non-increase update will cancel it — switch on the acknowledgement to proceed.');
      return;
    }
    let maxTx: bigint;
    let cap: bigint;
    try {
      maxTx = parseUsdg(maxPerTx || '0');
      cap = parseUsdg(dailyCap || '0');
    } catch {
      pushToast('blocked', 'Invalid caps', 'Enter valid USDG amounts for both caps.');
      return;
    }
    if (maxTx === 0n || cap === 0n) {
      pushToast('blocked', 'Invalid caps', 'Both caps must be greater than zero.');
      return;
    }
    const days = Number(expiryDays || '7');
    if (!Number.isFinite(days) || days <= 0) {
      pushToast('blocked', 'Invalid expiry', 'Session length must be at least 1 day.');
      return;
    }
    const expiry = BigInt(Math.floor(Date.now() / 1000) + days * 86400);
    const ok = await write(pol?.active ? 'Update agent policy' : 'Register agent policy', (wc) =>
      wc.writeContract({
        address: VAULT,
        abi: vaultAbi,
        functionName: 'registerAgent',
        args: [agentAccount.address, maxTx, cap, selectedTargets, expiry],
        account: owner!,
        chain: robinhoodTestnet,
      }),
    );
    if (ok) setAckCancel(false);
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

  const setGuardian = () => {
    if (!isAddress(guardianInput)) {
      pushToast('blocked', 'Guardian address invalid', 'Paste a valid 0x address for the pause-only guardian.');
      return;
    }
    void write('Set guardian', (wc) =>
      wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setGuardian', args: [guardianInput as Address], account: owner!, chain: robinhoodTestnet }),
    );
  };

  const busyLabel = busy;

  return (
    <div className="mt-10 space-y-6">
      {/* summary */}
      <div className="card p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="text-xs font-semibold tracking-[0.08em] text-zinc-400 uppercase">Your vault balance</p>
            <p className="tnum mt-2 text-5xl font-bold tracking-tight text-zinc-50">
              {mine.vaultBalance !== undefined ? `$${fmt(mine.vaultBalance)}` : <Skeleton className="h-12 w-56" />}
              <span className="ml-2 text-lg font-medium text-zinc-400">mUSDG</span>
            </p>
            <p className="mt-2 flex items-center gap-2 text-sm text-zinc-400">
              Owner <AddressLine address={owner!} label="Your address" />
            </p>
          </div>
          <span className={`badge ${mine.paused ? 'badge-rose' : 'badge-mint'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${mine.paused ? 'bg-rose-400' : 'bg-emerald-400'}`} />
            {mine.paused === undefined ? 'Loading…' : mine.paused ? 'Frozen' : 'Kill-switch armed'}
          </span>
        </div>
        <div className="mt-8">
          <div className="w-full">
            <AllowanceBar remaining={mine.remaining} cap={pol?.dailyCap} />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
            <Stat label="Wallet mUSDG">{mine.walletBalance !== undefined ? `$${fmt(mine.walletBalance)}` : '—'}</Stat>
            <Stat label="Wallet ETH">{mine.ownerEth !== undefined ? fmtEth(mine.ownerEth) : '—'}</Stat>
            <Stat label="Per-tx cap">{pol?.active ? `$${fmt(pol.maxPerTx)}` : 'No policy'}</Stat>
            <Stat label="Session">{pol?.active ? `Until ${fmtDate(pol.expiry)}` : 'Not registered'}</Stat>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* funding */}
        <div className="card flex flex-col p-6">
          <h2 className="text-base font-semibold text-zinc-50">Funding</h2>
          <p className="mt-1 text-sm leading-relaxed text-zinc-400">Mint free test mUSDG, deposit it into your vault, withdraw any time — even while frozen.</p>
          <div className="mt-5 space-y-4">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="deposit-amt">Deposit amount (mUSDG)</label>
                <input id="deposit-amt" className="input tnum font-mono" inputMode="decimal" value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} />
              </div>
              <button type="button" onClick={() => void deposit()} disabled={busyLabel !== null} className="btn btn-primary">
                {busyLabel?.startsWith('Deposit') || busyLabel === 'Approve mUSDG' ? 'Working…' : 'Approve + Deposit'}
              </button>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="withdraw-amt">Withdraw amount (blank = all)</label>
                <input id="withdraw-amt" className="input tnum font-mono" inputMode="decimal" placeholder={mine.vaultBalance !== undefined ? fmt(mine.vaultBalance) : '0.00'} value={withdrawAmt} onChange={(e) => setWithdrawAmt(e.target.value)} />
              </div>
              <button type="button" onClick={() => void withdraw()} disabled={busyLabel !== null} className="btn btn-secondary">
                Withdraw
              </button>
            </div>
          </div>
          <div className="mt-auto pt-5">
            <button type="button" onClick={() => void mint()} disabled={busyLabel !== null} className="btn btn-ghost w-full">
              Mint 10,000 test mUSDG
            </button>
          </div>
        </div>

        {/* kill-switch */}
        <div className="card flex flex-col p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-50">
            <IconSnowflake size={17} className="text-zinc-400" /> Emergency kill-switch
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-zinc-400">
            Freezing stops every agent payment instantly. Your funds are never trapped — withdrawals keep working while frozen.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {mine.paused ? (
              <button
                type="button"
                disabled={busyLabel !== null}
                onClick={() => void write('Unpause vault', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'unpause', account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-primary"
              >
                Unfreeze vault
              </button>
            ) : (
              <button
                type="button"
                disabled={busyLabel !== null}
                onClick={() => void write('Emergency freeze', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'emergencyPause', account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-danger-soft"
              >
                Freeze agent spending now
              </button>
            )}
            <button type="button" onClick={() => navigate('simulator')} className="btn btn-ghost">
              Test the freeze
            </button>
          </div>

          <div className="hairline-t mt-6 pt-5">
            <p className="label">Pause-only guardian</p>
            <p className="text-sm text-zinc-400">
              {mine.guardian ? (
                <>Current guardian: <AddressLine address={mine.guardian} label="Guardian" /></>
              ) : (
                'No guardian set. A guardian can freeze your vault in an emergency — it can never move funds.'
              )}
            </p>
            <div className="mt-3 flex items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="guardian-addr">Guardian address</label>
                <input id="guardian-addr" className="input font-mono text-sm" placeholder="0x…" value={guardianInput} onChange={(e) => setGuardianInput(e.target.value)} />
              </div>
              <button type="button" onClick={setGuardian} disabled={busyLabel !== null} className="btn btn-secondary">
                Set guardian
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* policy builder */}
      <div className="card p-6 sm:p-8">
        <h2 className="text-base font-semibold text-zinc-50">Agent policy</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Your agent gets a session key that lives only in this browser. Cap increases are timelocked for 24 hours;
          decreases apply instantly. New merchants are timelocked too — removals are instant.
        </p>

        <div className="card-soft mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3.5">
          <span className="flex items-center gap-2 text-sm text-zinc-400">
            <IconKey size={15} className="text-zinc-400" /> Session agent
            {agentAccount ? <AddressLine address={agentAccount.address} label="Agent session key" /> : <Skeleton className="h-4 w-28" />}
          </span>
          <span className="tnum text-sm text-zinc-400">
            Gas: <span className="font-mono text-zinc-200">{mine.agentEth !== undefined ? `${fmtEth(mine.agentEth)} ETH` : '—'}</span>
          </span>
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={() => void fundAgentGas()} disabled={busyLabel !== null || !agentAccount} className="btn btn-secondary btn-sm">
              Fund gas 0.001 ETH
            </button>
            <button type="button" onClick={regenerateAgent} className="btn btn-ghost btn-sm">
              <IconRefresh size={13} /> New key
            </button>
          </span>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="max-per-tx">Max per transaction ($)</label>
            <input id="max-per-tx" className="input tnum font-mono" inputMode="decimal" value={maxPerTx} onChange={(e) => setMaxPerTx(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="daily-cap">Rolling 24h cap ($)</label>
            <input id="daily-cap" className="input tnum font-mono" inputMode="decimal" value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="expiry-days">Session length (days)</label>
            <input id="expiry-days" className="input tnum font-mono" inputMode="numeric" value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
          </div>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div>
            <p className="label">Merchant allowlist for this policy</p>
            <div className="space-y-2">
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                <span className="text-sm text-zinc-200">CloudAPI <span className="font-mono text-xs text-zinc-400">{shortAddr(CLOUD_API)}</span></span>
                <Switch on={useCloud} onToggle={() => setUseCloud((v) => !v)} label="Allow CloudAPI" />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                <span className="text-sm text-zinc-200">RWA-DCA <span className="font-mono text-xs text-zinc-400">{shortAddr(RWA_DCA)}</span></span>
                <Switch on={useRwa} onToggle={() => setUseRwa((v) => !v)} label="Allow RWA-DCA" />
              </label>
              {customTargets.map((t) => (
                <p key={t} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-sm text-zinc-200">
                  Custom merchant <span className="font-mono text-xs text-zinc-400">{shortAddr(t)}</span>
                  <span className="badge badge-slate">Included</span>
                </p>
              ))}
            </div>
            <div className="mt-3 flex items-end gap-2">
              <div className="flex-1">
                <label className="label" htmlFor="custom-target">Add merchant address</label>
                <input
                  id="custom-target"
                  className={`input font-mono text-sm ${targetError ? 'input-error' : ''}`}
                  placeholder="0x…"
                  value={customTarget}
                  onChange={(e) => setCustomTarget(e.target.value)}
                  aria-invalid={Boolean(targetError)}
                />
              </div>
              <button type="button" onClick={addCustomTarget} className="btn btn-secondary">
                Add target
              </button>
            </div>
            {targetError && (
              <p className="mt-2 flex items-center gap-1.5 text-[13px] text-rose-300" role="alert">
                <IconAlert size={14} /> {targetError}
              </p>
            )}
          </div>

          <div>
            <p className="label">Live allowlist status</p>
            <div className="space-y-2">
              {targets.length === 0 && <Skeleton className="h-24 w-full" />}
              {targets.map((t) => {
                const scheduled = !t.allowed && t.pendingEffectiveAt > 0n;
                const ready = scheduled && t.pendingEffectiveAt <= nowSec;
                return (
                  <div key={t.address} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                    <span className="text-sm font-medium text-zinc-200">{t.label}</span>
                    <span className="font-mono text-xs text-zinc-400">{shortAddr(t.address)}</span>
                    <span className={`badge ${t.allowed ? 'badge-mint' : scheduled ? 'badge-amber' : 'badge-slate'}`}>
                      {t.allowed ? 'Active' : scheduled ? (ready ? 'Ready to activate' : `Timelocked until ${fmtDateTime(t.pendingEffectiveAt)}`) : 'Not allowed'}
                    </span>
                    <span className="ml-auto flex gap-1.5">
                      {t.allowed && (
                        <button
                          type="button"
                          disabled={busyLabel !== null}
                          onClick={() => void write(`Remove target ${shortAddr(t.address)}`, (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setTargetAllowed', args: [agentAccount!.address, t.address, false], account: owner!, chain: robinhoodTestnet }))}
                          className="btn btn-ghost btn-sm"
                        >
                          Remove
                        </button>
                      )}
                      {!t.allowed && !scheduled && (
                        <button
                          type="button"
                          disabled={busyLabel !== null}
                          onClick={() => void write(`Schedule target ${shortAddr(t.address)}`, (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'setTargetAllowed', args: [agentAccount!.address, t.address, true], account: owner!, chain: robinhoodTestnet }))}
                          className="btn btn-secondary btn-sm"
                        >
                          Schedule add
                        </button>
                      )}
                      {ready && (
                        <button
                          type="button"
                          disabled={busyLabel !== null}
                          onClick={() => void write(`Activate target ${shortAddr(t.address)}`, (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'activateTarget', args: [owner!, agentAccount!.address, t.address], account: owner!, chain: robinhoodTestnet }))}
                          className="btn btn-primary btn-sm"
                        >
                          Activate
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-zinc-400">
              Adding a merchant starts a 24h timelock before it can be activated. Removing one is instant.
            </p>
          </div>
        </div>

        {pending?.exists && (
          <div className="mt-6 rounded-2xl border border-amber-400/25 bg-amber-400/[0.05] px-5 py-4">
            <p className="text-sm font-semibold text-amber-200">Timelocked increase pending</p>
            <p className="tnum mt-1 text-sm leading-relaxed text-zinc-300">
              New caps ${fmt(pending.maxPerTx)} / ${fmt(pending.dailyCap)} take effect {fmtDateTime(pending.effectiveAt)}
              {pendingReady ? ' — ready to execute now.' : '.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyLabel !== null || !pendingReady}
                onClick={() => void write('Execute pending increase', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'executePendingIncrease', args: [owner!, agentAccount!.address], account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-primary btn-sm"
              >
                Execute increase
              </button>
              <button
                type="button"
                disabled={busyLabel !== null}
                onClick={() => void write('Cancel pending increase', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'cancelPendingIncrease', args: [agentAccount!.address], account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-ghost btn-sm"
              >
                Cancel increase
              </button>
            </div>
          </div>
        )}

        {needsCancelAck && (
          <div className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-400/[0.05] px-5 py-4" role="alert">
            <p className="flex items-start gap-2 text-sm leading-relaxed text-rose-200">
              <IconAlert size={16} className="mt-0.5 shrink-0" />
              <span>
                <strong>Heads up:</strong> a timelocked cap increase is pending. Submitting this update — which does not
                raise your caps — will <strong>cancel that pending increase</strong>. To remove merchants instead, use
                the Remove buttons above (instant, no side effects).
              </span>
            </p>
            <label className="mt-3 flex items-center gap-3 text-sm text-zinc-200">
              <Switch on={ackCancel} onToggle={() => setAckCancel((v) => !v)} label="I understand this cancels the pending increase" />
              I understand — cancel the pending increase and apply this update
            </label>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void register()} disabled={busyLabel !== null || !agentAccount} className="btn btn-primary">
            {busyLabel?.includes('policy') ? 'Working…' : pol?.active ? 'Update agent policy' : 'Register agent policy'}
          </button>
          {pol?.active && (
            <>
              <button
                type="button"
                disabled={busyLabel !== null}
                onClick={() => void write('Cancel signed intents', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'cancelNonce', args: [owner!, agentAccount!.address], account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-ghost"
              >
                Invalidate signed intents
              </button>
              <button
                type="button"
                disabled={busyLabel !== null}
                onClick={() => void write('Revoke agent', (wc) => wc.writeContract({ address: VAULT, abi: vaultAbi, functionName: 'revokeAgent', args: [agentAccount!.address], account: owner!, chain: robinhoodTestnet }))}
                className="btn btn-danger-soft"
              >
                Revoke agent
              </button>
            </>
          )}
        </div>
        <p className="mt-4 flex items-center gap-2 text-[13px] text-zinc-400">
          <IconShield size={14} className="shrink-0" />
          Raising caps schedules a 24h timelock — a stolen session key can never quietly raise its own limits.
        </p>
      </div>
    </div>
  );
}
