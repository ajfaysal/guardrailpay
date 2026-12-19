import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createWalletClient,
  encodeFunctionData,
  http,
  parseEther,
  type Address,
  type Hex,
} from 'viem';
import { vaultAbi } from '../lib/abi';
import {
  CLOUD_API,
  DEMO_AGENT,
  DEMO_OWNER,
  PROOF_TXS,
  STRANGER,
  VAULT,
  decodeRevert,
  fmt,
  fmtInt,
  parseUsdg,
  publicClient,
  robinhoodTestnet,
  simulatePayment,
  type SimulationResult,
} from '../lib/chain';
import { useWallet } from '../lib/wallet';
import { IconBan, IconCheck, IconPlay, IconShield, IconShieldCheck, IconStop, IconZap } from '../components/icons';
import { LiveBlockPill, RailIcon, Switch, TxLink } from '../components/ui';

type ScenarioKey = 'honest' | 'drain' | 'offlist' | 'frozen';

interface Scenario {
  key: ScenarioKey;
  label: string;
  amountLabel: string;
  target: Address;
  targetLabel: string;
  amount: bigint;
  dot: string;
  blurb: string;
}

const SCENARIOS: Scenario[] = [
  {
    key: 'honest',
    label: '$10 Honest',
    amountLabel: '$10.00',
    target: CLOUD_API,
    targetLabel: 'CloudAPI',
    amount: parseUsdg('10'),
    dot: 'bg-emerald-400',
    blurb: 'A normal agent payment, inside every limit.',
  },
  {
    key: 'drain',
    label: '$500 Drain',
    amountLabel: '$500.00',
    target: CLOUD_API,
    targetLabel: 'CloudAPI',
    amount: parseUsdg('500'),
    dot: 'bg-rose-400',
    blurb: 'A prompt-injected agent tries to drain the vault in one payment.',
  },
  {
    key: 'offlist',
    label: 'Off-Allowlist',
    amountLabel: '$5.00',
    target: STRANGER,
    targetLabel: 'Unknown wallet',
    amount: parseUsdg('5'),
    dot: 'bg-rose-400',
    blurb: 'A small payment to a recipient the owner never approved.',
  },
  {
    key: 'frozen',
    label: 'Frozen Vault',
    amountLabel: '$10.00',
    target: CLOUD_API,
    targetLabel: 'CloudAPI',
    amount: parseUsdg('10'),
    dot: 'bg-amber-400',
    blurb: 'The owner hit the kill-switch. Even a valid payment must stop.',
  },
];

interface Receipt {
  scenario: Scenario;
  mode: 'simulation' | 'broadcast';
  ok: boolean;
  errorName: string;
  errorDetail: string;
  copy: string;
  rails: SimulationResult['rails'];
  block: bigint;
  hash?: Hex;
  frozenOverride: boolean;
  againstDemo: boolean;
}

export default function Simulator() {
  const { owner, agentAccount, mine, demo, pushToast, refreshMine, refreshDemo, navigate } = useWallet();
  const [scenarioKey, setScenarioKey] = useState<ScenarioKey>('honest');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [signedMode, setSignedMode] = useState(false);
  const [gasWarning, setGasWarning] = useState(false);
  const runIdRef = useRef(0);

  const scenario = SCENARIOS.find((s) => s.key === scenarioKey) ?? SCENARIOS[0];
  const hasOwnPolicy = Boolean(owner && agentAccount && mine.policy?.active);
  const canBroadcast = hasOwnPolicy;
  const block = demo.block;

  const simFor = useCallback(
    async (sc: Scenario): Promise<SimulationResult> => {
      const own = hasOwnPolicy ? owner! : DEMO_OWNER;
      const ag = hasOwnPolicy ? agentAccount!.address : DEMO_AGENT;
      const frozenOverride = sc.key === 'frozen' && !(hasOwnPolicy && mine.paused);
      return simulatePayment(own, ag, sc.target, sc.amount, { frozenOverride });
    },
    [hasOwnPolicy, owner, agentAccount, mine.paused],
  );

  const toSimReceipt = useCallback(
    (sc: Scenario, sim: SimulationResult): Receipt => ({
      scenario: sc,
      mode: 'simulation',
      ok: sim.ok,
      errorName: sim.errorName,
      errorDetail: sim.errorDetail,
      copy: sim.copy,
      rails: sim.rails,
      block: sim.checkedAtBlock,
      frozenOverride: sim.frozenOverride,
      againstDemo: !hasOwnPolicy,
    }),
    [hasOwnPolicy],
  );

  /** simFor with a hard ceiling so a stalled RPC can never hang the UI. */
  const simWithTimeout = useCallback(
    async (sc: Scenario): Promise<SimulationResult> =>
      Promise.race([
        simFor(sc),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('sim-timeout')), 20_000)),
      ]),
    [simFor],
  );

  /** Live read-only check; runs automatically on scenario switch. */
  const runSimulation = useCallback(
    async (sc: Scenario) => {
      const id = ++runIdRef.current;
      setChecking(true);
      setReceipt(null);
      setGasWarning(false);
      try {
        const sim = await simWithTimeout(sc);
        if (runIdRef.current !== id) return; // superseded by a newer run
        setReceipt(toSimReceipt(sc, sim));
      } catch (e) {
        if (runIdRef.current !== id) return;
        if (e instanceof Error && e.message === 'sim-timeout') {
          pushToast('blocked', 'Live check timed out', 'Chain 46630 RPC is responding slowly. Tap "Run Live Check" to try again — no transaction was sent.');
        } else {
          pushToast('blocked', 'Live check failed', `Could not reach Chain 46630 RPC. ${decodeRevert(e).copy}`);
        }
      } finally {
        if (runIdRef.current === id) setChecking(false);
      }
    },
    [simWithTimeout, toSimReceipt, pushToast],
  );

  // Auto-run the live check whenever the scenario (or the checked vault) changes.
  useEffect(() => {
    void runSimulation(scenario);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenarioKey, hasOwnPolicy, owner, mine.paused]);

  const broadcast = useCallback(async (): Promise<{ hash: Hex; ok: boolean; errorName: string; errorDetail: string; copy: string }> => {
    const ag = agentAccount!;
    const own = owner!;
    const awc = createWalletClient({ account: ag, chain: robinhoodTestnet, transport: http() });
    let data: Hex;
    if (scenario.key === 'honest' && signedMode) {
      const domainRes = (await publicClient.readContract({ address: VAULT, abi: vaultAbi, functionName: 'eip712Domain' })) as unknown as readonly [
        string, string, string, bigint, Address, string, bigint[],
      ];
      const nonce = mine.policy?.nonce ?? 0n;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const signature = await ag.signTypedData({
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
        message: { owner: own, agent: ag.address, target: scenario.target, amount: scenario.amount, nonce, deadline },
      });
      data = encodeFunctionData({
        abi: vaultAbi,
        functionName: 'agentPayWithSignature',
        args: [own, ag.address, scenario.target, scenario.amount, nonce, deadline, signature],
      });
    } else {
      data = encodeFunctionData({ abi: vaultAbi, functionName: 'agentPay', args: [own, scenario.target, scenario.amount] });
    }
    // Explicit gas so rogue payments are broadcast and revert onchain (real proof),
    // instead of being stopped by client-side gas estimation.
    const hash = await awc.sendTransaction({ to: VAULT, data, gas: 250_000n });
    const rcpt = await publicClient.waitForTransactionReceipt({ hash });
    if (rcpt.status === 'success') {
      return { hash, ok: true, errorName: 'None', errorDetail: 'None', copy: 'Payment confirmed onchain. Vault balance and rolling allowance updated.' };
    }
    let decoded = decodeRevert(new Error('reverted'));
    try {
      await publicClient.call({ account: ag.address, to: VAULT, data });
    } catch (e) {
      decoded = decodeRevert(e);
    }
    return { hash, ok: false, errorName: decoded.name, errorDetail: decoded.detail, copy: `${decoded.copy} $0 lost.` };
  }, [agentAccount, owner, scenario, signedMode, mine.policy?.nonce]);

  const run = useCallback(async () => {
    if (busy) return;
    if (!canBroadcast) {
      await runSimulation(scenario);
      return;
    }
    const id = ++runIdRef.current;
    setBusy(true);
    setChecking(true);
    setReceipt(null);
    setGasWarning(false);
    try {
      const sim = await simWithTimeout(scenario);
      if (runIdRef.current !== id) return;
      const frozenOverride = scenario.key === 'frozen' && !mine.paused;
      if (frozenOverride) {
        setReceipt(toSimReceipt(scenario, sim));
        return;
      }
      if ((mine.agentEth ?? 0n) < parseEther('0.0002')) {
        setGasWarning(true);
        setReceipt(toSimReceipt(scenario, sim));
        return;
      }
      const res = await broadcast();
      if (runIdRef.current !== id) return;
      const after = await simWithTimeout(scenario);
      if (runIdRef.current !== id) return;
      setReceipt({
        scenario,
        mode: 'broadcast',
        ok: res.ok,
        errorName: res.errorName,
        errorDetail: res.errorDetail,
        copy: res.copy,
        rails: sim.rails,
        block: after.checkedAtBlock,
        hash: res.hash,
        frozenOverride: false,
        againstDemo: false,
      });
      pushToast(
        res.ok ? 'success' : 'blocked',
        res.ok ? 'Payment settled onchain' : 'Attack blocked onchain — $0 lost',
        res.copy,
        res.hash,
      );
      await Promise.all([refreshMine(), refreshDemo()]);
    } catch (e) {
      if (runIdRef.current !== id) return;
      if (e instanceof Error && e.message === 'sim-timeout') {
        pushToast('blocked', 'Live check timed out', 'Chain 46630 RPC is responding slowly. Tap the button to try again — no transaction was sent.');
      } else {
        pushToast('blocked', 'Live check failed', `Could not reach Chain 46630 RPC. ${decodeRevert(e).copy}`);
      }
    } finally {
      if (runIdRef.current === id) {
        setBusy(false);
        setChecking(false);
      }
    }
  }, [busy, canBroadcast, runSimulation, scenario, simWithTimeout, toSimReceipt, mine.paused, mine.agentEth, broadcast, pushToast, refreshMine, refreshDemo]);

  return (
    <div className="mx-auto max-w-6xl px-5 pt-12 pb-4 sm:px-8 sm:pt-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-zinc-50 sm:text-4xl">Live firewall simulator</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-300">
            Pick a scenario and run it against the real contract on Chain 46630. No wallet needed — the verdict comes
            from live onchain policy checks.
          </p>
        </div>
        <LiveBlockPill block={block} />
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[380px_1fr] lg:items-start">
        {/* controls */}
        <div className="card flex flex-col p-6">
          <p className="label">Scenario</p>
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Payment scenario">
            {SCENARIOS.map((s) => {
              const selected = s.key === scenarioKey;
              return (
                <button
                  key={s.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={busy}
                  onClick={() => setScenarioKey(s.key)}
                  className={`focus-ring flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                    selected
                      ? 'border-white/30 bg-white/[0.08] text-zinc-50'
                      : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-white/20 hover:text-zinc-100'
                  }`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} />
                  <span className="truncate">{s.label}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-4 min-h-10 text-sm leading-relaxed text-zinc-400">{scenario.blurb}</p>

          <div className="card-soft mt-2 px-4 py-3">
            <p className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-zinc-400">Payment</span>
              <span className="tnum font-mono font-semibold text-zinc-50">
                {scenario.amountLabel} <span className="text-zinc-400">→ {scenario.targetLabel}</span>
              </span>
            </p>
            <p className="mt-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="text-zinc-400">Checked against</span>
              <span className="font-medium text-zinc-200">{hasOwnPolicy ? 'Your vault' : 'Live demo vault'}</span>
            </p>
          </div>

          {canBroadcast && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-sm text-zinc-300">
                EIP-712 signed intent
                <span className="block text-xs text-zinc-400">Agent signs, anyone can relay</span>
              </span>
              <Switch on={signedMode} onToggle={() => setSignedMode((v) => !v)} label="Use EIP-712 signed payment intent" />
            </div>
          )}

          <div className="mt-auto pt-6">
            <button type="button" onClick={() => void run()} disabled={busy || checking} className="btn btn-primary w-full">
              <IconZap size={16} />
              {busy ? 'Broadcasting…' : checking ? 'Checking Chain 46630…' : canBroadcast ? 'Broadcast Onchain Tx' : 'Run Live Check on Chain 46630'}
            </button>
            {owner && !hasOwnPolicy && (
              <p className="mt-3 text-center text-[13px] leading-relaxed text-zinc-400">
                Your wallet has no agent policy yet — checks run against the demo vault.{' '}
                <button type="button" onClick={() => navigate('vault')} className="font-semibold text-emerald-300 hover:text-emerald-200">
                  Set up your vault
                </button>{' '}
                to broadcast for real.
              </p>
            )}
            {!owner && (
              <p className="mt-3 text-center text-[13px] leading-relaxed text-zinc-400">
                Read-only live checks. Connect a wallet to broadcast real transactions.
              </p>
            )}
            {gasWarning && (
              <p className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2.5 text-[13px] leading-relaxed text-amber-200">
                Your agent key needs a little testnet ETH for gas before it can broadcast.{' '}
                <button type="button" onClick={() => navigate('vault')} className="font-semibold underline underline-offset-2">
                  Fund it in the Vault tab
                </button>
                . The verdict above is the live simulation.
              </p>
            )}
          </div>
        </div>

        {/* verdict receipt */}
        <div className="lg:sticky lg:top-24">
          {receipt ? (
            <VerdictReceipt receipt={receipt} />
          ) : checking ? (
            <div className="card flex min-h-[380px] flex-col px-6 py-6 sm:px-8" aria-live="polite" aria-label="Checking Chain 46630">
              <div className="flex items-center gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/[0.04] text-zinc-400 ring-1 ring-white/[0.08]">
                  <IconShield size={24} />
                </span>
                <div>
                  <p className="text-lg font-semibold text-zinc-100">Checking Chain 46630…</p>
                  <p className="tnum mt-0.5 font-mono text-sm text-zinc-400">
                    {scenario.amountLabel} → {scenario.targetLabel}
                  </p>
                </div>
                <span className="badge badge-slate ml-auto">Live Chain 46630 Simulation</span>
              </div>
              <div className="mt-6 space-y-2.5">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-1 py-1">
                    <span className="skeleton h-6 w-6 rounded-full" />
                    <span className="skeleton h-4 w-36" />
                    <span className="skeleton ml-auto h-4 w-24" />
                  </div>
                ))}
              </div>
              <p className="mt-6 text-[13px] text-zinc-400">Running checkPolicy and the real payment call against the live contract…</p>
            </div>
          ) : (
            <div className="flex min-h-[380px] flex-col items-center justify-center rounded-3xl border border-dashed border-white/[0.12] px-6 py-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.04] text-zinc-400 ring-1 ring-white/[0.08]">
                <IconShield size={26} />
              </span>
              <h2 className="mt-5 text-lg font-semibold text-zinc-100">No verdict yet</h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-400">
                Run a live check and the real contract on Chain 46630 will decide the payment across all six guardrails.
              </p>
            </div>
          )}
        </div>
      </div>

      <ProofTimeline />
    </div>
  );
}

function VerdictReceipt({ receipt }: { receipt: Receipt }) {
  const { scenario, ok } = receipt;
  return (
    <div className="card receipt-in overflow-hidden" aria-live="polite">
      <div className="flex flex-wrap items-center gap-4 px-6 pt-6 sm:px-8">
        <span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ring-1 ${
            ok ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-400/30' : 'bg-rose-500/10 text-rose-300 ring-rose-400/30'
          }`}
        >
          {ok ? <IconShieldCheck size={24} /> : <IconBan size={24} />}
        </span>
        <div className="min-w-0">
          <p className={`text-2xl font-bold tracking-tight ${ok ? 'text-emerald-300' : 'text-rose-300'}`}>
            {ok ? 'ALLOWED' : 'BLOCKED'}
            {!ok && receipt.mode === 'broadcast' && <span className="text-zinc-100"> — $0 lost</span>}
          </p>
          <p className="tnum mt-0.5 font-mono text-sm text-zinc-400">
            {scenario.amountLabel} → {scenario.targetLabel}
          </p>
        </div>
        <span className={`badge ml-auto ${ok ? 'badge-mint' : 'badge-rose'}`}>
          {receipt.mode === 'broadcast' ? 'Broadcast onchain' : 'Live Chain 46630 Simulation'}
        </span>
      </div>

      <p className="px-6 pt-4 text-[15px] leading-relaxed text-zinc-300 sm:px-8">{receipt.copy}</p>

      {receipt.frozenOverride && (
        <p className="mx-6 mt-4 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-4 py-3 text-[13px] leading-relaxed text-amber-200 sm:mx-8">
          Simulated freeze: the real contract code executed with the kill-switch flipped inside a read-only{' '}
          <span className="font-mono">eth_call</span> state override — the demo vault itself is not frozen. The original
          onchain freeze proof is step 5 of the timeline below.
        </p>
      )}

      <ul className="mt-6 space-y-1 px-3 pb-2 sm:px-5">
        {receipt.rails.map((r, i) => (
          <li
            key={r.label}
            className="rail-in flex items-center gap-3 rounded-xl px-3 py-2.5"
            style={{ animationDelay: `${i * 70}ms` }}
          >
            <RailIcon pass={r.pass} />
            <span className="text-sm font-medium text-zinc-200">{r.label}</span>
            <span className="tnum ml-auto text-right font-mono text-[13px] text-zinc-400">{r.detail}</span>
          </li>
        ))}
      </ul>

      <div className="hairline-t mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4 sm:px-8">
        <span className="tnum font-mono text-xs text-zinc-400">Block #{fmtInt(receipt.block)}</span>
        {!ok && receipt.errorName !== 'None' && (
          <span className="tnum rounded-md bg-rose-500/10 px-2 py-0.5 font-mono text-xs font-semibold whitespace-normal break-words text-rose-300 ring-1 ring-rose-400/25">
            {receipt.errorDetail}
          </span>
        )}
        <span className="text-xs text-zinc-400">{receipt.againstDemo ? 'Demo vault policy' : 'Your vault policy'}</span>
        {receipt.hash && <TxLink hash={receipt.hash} className="ml-auto text-[13px]" />}
        {receipt.mode === 'simulation' && !receipt.hash && (
          <span className="ml-auto max-w-full text-xs whitespace-normal break-words text-zinc-400">
            Connect a wallet to broadcast
          </span>
        )}
      </div>
    </div>
  );
}

function ProofTimeline() {
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    setPlaying(false);
  }, []);

  const play = useCallback(() => {
    stop();
    setPlaying(true);
    setStep(0);
    let i = 0;
    timer.current = window.setInterval(() => {
      i += 1;
      if (i >= PROOF_TXS.length) {
        stop();
        setStep(PROOF_TXS.length);
        return;
      }
      setStep(i);
    }, 3000);
  }, [stop]);

  useEffect(() => () => stop(), [stop]);

  const progress = step < 0 ? 0 : Math.min(100, ((step + 1) / PROOF_TXS.length) * 100);

  return (
    <section className="mt-16" aria-label="Verified onchain proof timeline">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">Verified onchain proof</h2>
          <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Six real transactions on Chain 46630: the honest payment, both attacks, the freeze, and the owner withdrawal.
          </p>
        </div>
        {playing ? (
          <button type="button" onClick={stop} className="btn btn-secondary btn-sm">
            <IconStop size={13} /> Stop
          </button>
        ) : (
          <button type="button" onClick={play} className="btn btn-primary btn-sm">
            <IconPlay size={13} /> Play 60s Walkthrough
          </button>
        )}
      </div>

      <div className="mt-5 h-1 w-full overflow-hidden rounded-full bg-white/[0.07]" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Walkthrough progress">
        <div className="allowance-fill h-full rounded-full bg-emerald-400" style={{ width: `${progress}%` }} />
      </div>

      <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PROOF_TXS.map((t, i) => {
          const active = step === i;
          const done = step > i || step >= PROOF_TXS.length;
          return (
            <li key={t.hash}>
              <div
                className={`card flex h-full w-full flex-col p-5 transition-all ${
                  active ? 'step-active border-emerald-400/40' : done ? 'border-white/[0.14]' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    stop();
                    setStep(i);
                  }}
                  aria-current={active ? 'step' : undefined}
                  className="focus-ring flex items-center gap-2.5 rounded-lg text-left"
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-1 ${
                      t.ok
                        ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-400/30'
                        : 'bg-rose-500/10 text-rose-300 ring-rose-400/30'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="text-sm font-semibold text-zinc-100">{t.step}</span>
                </button>
                <span className="mt-2.5 text-[13px] leading-relaxed text-zinc-400">{t.outcome}</span>
                <span className="mt-auto pt-3">
                  <TxLink hash={t.hash} className="text-[13px]">
                    {`Proof tx ${i + 1}`}
                  </TxLink>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      {step >= PROOF_TXS.length && (
        <p className="mt-4 flex items-center gap-2 text-sm text-zinc-300">
          <IconCheck size={15} className="text-emerald-300" />
          Walkthrough complete — the honest payment settled, both attacks reverted, the freeze held, and the owner withdrew while frozen.
        </p>
      )}
    </section>
  );
}
