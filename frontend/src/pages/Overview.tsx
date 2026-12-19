import { useState } from 'react';
import { PROOF_TXS, fmt } from '../lib/chain';
import { useWallet } from '../lib/wallet';
import { IconArrowRight, IconBan, IconCheck, IconExternal, IconShieldCheck } from '../components/icons';
import { LiveBlockPill, Skeleton } from '../components/ui';

type PreviewMode = 'honest' | 'attack';

export default function Overview() {
  const { navigate, demo } = useWallet();
  const [mode, setMode] = useState<PreviewMode>('honest');
  const honestTx = PROOF_TXS[0];
  const drainTx = PROOF_TXS[1];
  const activeTx = mode === 'honest' ? honestTx : drainTx;

  return (
    <div className="hero-glow">
      <section className="mx-auto max-w-6xl px-5 pt-16 pb-16 sm:px-8 sm:pt-24 sm:pb-20">
        <LiveBlockPill block={demo.block} />

        <h1 className="font-display mt-7 max-w-3xl text-[42px] leading-[1.05] font-bold sm:text-6xl">
          <span className="headline-silver">Give AI agents a budget,</span>
          <br className="hidden sm:block" />{' '}
          <span className="headline-emerald">not your wallet.</span>
        </h1>

        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-zinc-300">
          GuardRailPay is a non-custodial USDG firewall. Set onchain spending caps, merchant allowlists and an instant
          kill-switch — the contract checks every payment your agent makes, so a compromised agent can never drain you.
        </p>

        <div className="mt-9 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => navigate('simulator')} className="btn btn-primary">
            Try Live Firewall
            <IconArrowRight size={16} />
          </button>
          <button type="button" onClick={() => navigate('vault')} className="btn btn-secondary">
            Open Vault Console
          </button>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-20" aria-label="Onchain policy firewall">
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-6 sm:px-8">
            <h2 className="font-display flex items-center gap-2 text-sm font-bold tracking-wide text-zinc-200 uppercase">
              <IconShieldCheck size={16} className="text-emerald-300" />
              Onchain Policy Firewall
            </h2>
            <LiveBlockPill block={demo.block} />
          </div>

          <div className="px-6 pt-6 pb-2 sm:px-8">
            <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
              <div className="card-soft flex-1 px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">AI Agent</p>
                <p className="mt-1 text-sm font-medium text-zinc-200">Session key</p>
              </div>
              <IconArrowRight size={18} className="mx-auto rotate-90 text-zinc-500 sm:rotate-0" />
              <div className="flex-1 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.04] px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-emerald-300 uppercase">AgentPolicyVault</p>
                <p className="mt-1 text-sm font-medium text-zinc-100">Caps · Allowlist · Kill-switch</p>
              </div>
              <IconArrowRight size={18} className="mx-auto rotate-90 text-zinc-500 sm:rotate-0" />
              <div className="card-soft flex-1 px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">Merchant</p>
                <p className="mt-1 text-sm font-medium text-zinc-200">Paid only if policy passes</p>
              </div>
            </div>
          </div>

          {/* interactive honest / attack toggle */}
          <div className="px-6 pt-5 sm:px-8">
            <div className="inline-flex rounded-full border border-white/[0.1] bg-white/[0.03] p-1" role="tablist" aria-label="Preview scenario">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'honest'}
                onClick={() => setMode('honest')}
                className={`focus-ring rounded-full px-4 py-2 text-sm font-semibold transition-colors duration-[140ms] ${
                  mode === 'honest' ? 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-400/40' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Honest $10
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'attack'}
                onClick={() => setMode('attack')}
                className={`focus-ring rounded-full px-4 py-2 text-sm font-semibold transition-colors duration-[140ms] ${
                  mode === 'attack' ? 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/40' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Attack $500
              </button>
            </div>

            <div key={mode} className="verdict-swap mt-4">
              <a
                href={`https://explorer.testnet.chain.robinhood.com/tx/${activeTx.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`focus-ring group block rounded-2xl border bg-white/[0.02] p-5 transition-colors duration-[140ms] ${
                  mode === 'honest' ? 'border-emerald-400/25 hover:border-emerald-400/45' : 'border-rose-400/25 hover:border-rose-400/45'
                }`}
              >
                <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-zinc-50">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full ring-1 ${
                      mode === 'honest'
                        ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30'
                        : 'bg-rose-500/15 text-rose-300 ring-rose-400/30'
                    }`}
                  >
                    {mode === 'honest' ? <IconCheck size={13} /> : <IconBan size={13} />}
                  </span>
                  {mode === 'honest' ? '$10.00 to CloudAPI — Settled' : '$500.00 drain — Blocked · $0 lost'}
                  <span className={`badge ${mode === 'honest' ? 'badge-mint' : 'badge-rose'}`}>
                    {mode === 'honest' ? 'ALLOWED' : 'ExceedsPerTxCap'}
                  </span>
                  <IconExternal size={13} className="ml-auto text-zinc-400 transition-colors group-hover:text-zinc-200" />
                </p>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  {mode === 'honest'
                    ? 'An honest agent payment inside every limit. Settled onchain in seconds — the firewall stays invisible when the agent behaves.'
                    : 'A prompt-injected drain attempt reverted by the contract itself: $500.00 against a $25.00 cap. No human in the loop, $0 lost.'}
                </p>
                <p className="tnum mt-3 font-mono text-xs text-zinc-400">
                  Proof tx · {activeTx.hash.slice(0, 10)}…{activeTx.hash.slice(-6)} — tap to verify on Blockscout
                </p>
              </a>
            </div>
          </div>

          <div className="hairline-t mt-6 flex flex-wrap items-center justify-between gap-3 px-6 py-4 sm:px-8">
            <p className="text-sm text-zinc-400">
              Demo vault guarded right now:{' '}
              <span className="tnum font-mono font-semibold text-zinc-100">
                {demo.vaultBalance !== undefined ? `$${fmt(demo.vaultBalance)} mUSDG` : <Skeleton className="h-4 w-24 align-middle" />}
              </span>
            </p>
            <button type="button" onClick={() => navigate('simulator')} className="focus-ring inline-flex items-center gap-1.5 rounded text-sm font-semibold text-emerald-300 transition-colors hover:text-emerald-200">
              Run the live check yourself
              <IconArrowRight size={14} />
            </button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-4 sm:px-8" aria-label="Proof highlights">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { value: '81 / 81', label: 'Tests pass', sub: 'Unit, fuzz & invariant suites' },
            { value: '100.0%', label: 'Coverage', sub: 'Lines, branches & functions' },
            { value: 'Verified ✓', label: 'Blockscout', sub: 'Exact-match contract source' },
          ].map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => navigate('security')}
              className="focus-ring card group px-6 py-6 text-left transition-colors duration-[140ms] hover:border-white/20"
            >
              <p className="tnum font-display text-3xl font-bold text-zinc-50">{s.value}</p>
              <p className="mt-1 text-sm font-semibold text-zinc-200">{s.label}</p>
              <p className="mt-0.5 text-sm text-zinc-400">{s.sub}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
