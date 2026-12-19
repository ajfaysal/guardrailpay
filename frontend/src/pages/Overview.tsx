import { PROOF_TXS, fmt } from '../lib/chain';
import { useWallet } from '../lib/wallet';
import { IconArrowRight, IconBan, IconCheck, IconExternal, IconShieldCheck } from '../components/icons';
import { LiveBlockPill, Skeleton } from '../components/ui';

export default function Overview() {
  const { navigate, demo } = useWallet();
  const honestTx = PROOF_TXS[0];
  const drainTx = PROOF_TXS[1];

  return (
    <div className="hero-glow">
      <section className="mx-auto max-w-6xl px-5 pt-16 pb-16 sm:px-8 sm:pt-24 sm:pb-20">
        <div className="rise-in">
          <LiveBlockPill block={demo.block} />
        </div>

        <h1 className="rise-in mt-7 max-w-3xl text-[42px] leading-[1.05] font-bold tracking-tight text-zinc-50 sm:text-6xl" style={{ animationDelay: '60ms' }}>
          Give AI agents a budget,
          <br className="hidden sm:block" /> not your wallet.
        </h1>

        <p className="rise-in mt-6 max-w-2xl text-lg leading-relaxed text-zinc-400" style={{ animationDelay: '120ms' }}>
          GuardRailPay is a non-custodial USDG firewall. Set onchain spending caps, merchant allowlists and an instant
          kill-switch — the contract checks every payment your agent makes, so a compromised agent can never drain you.
        </p>

        <div className="rise-in mt-9 flex flex-wrap items-center gap-3" style={{ animationDelay: '180ms' }}>
          <button type="button" onClick={() => navigate('simulator')} className="btn btn-primary">
            Try Live Firewall
            <IconArrowRight size={16} />
          </button>
          <button type="button" onClick={() => navigate('vault')} className="btn btn-secondary">
            Open Vault
          </button>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-20" aria-label="Live firewall preview">
        <div className="card rise-in overflow-hidden" style={{ animationDelay: '220ms' }}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-6 sm:px-8">
            <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-zinc-300 uppercase">
              <IconShieldCheck size={16} className="text-emerald-300" />
              Live firewall preview
            </h2>
            <LiveBlockPill block={demo.block} />
          </div>

          <div className="px-6 pt-6 pb-2 sm:px-8">
            <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
              <div className="card-soft flex-1 px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">AI Agent</p>
                <p className="mt-1 text-sm font-medium text-zinc-200">Session key</p>
              </div>
              <IconArrowRight size={18} className="mx-auto rotate-90 text-zinc-600 sm:rotate-0" />
              <div className="flex-1 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.04] px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-emerald-300 uppercase">AgentPolicyVault</p>
                <p className="mt-1 text-sm font-medium text-zinc-100">Caps · Allowlist · Kill-switch</p>
              </div>
              <IconArrowRight size={18} className="mx-auto rotate-90 text-zinc-600 sm:rotate-0" />
              <div className="card-soft flex-1 px-4 py-3 text-center">
                <p className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">Merchant</p>
                <p className="mt-1 text-sm font-medium text-zinc-200">Paid only if policy passes</p>
              </div>
            </div>
          </div>

          <div className="grid gap-3 px-6 py-6 sm:grid-cols-2 sm:px-8">
            <a
              href={`https://explorer.testnet.chain.robinhood.com/tx/${honestTx.hash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring group rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5 transition-colors hover:border-emerald-400/30"
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
                  <IconCheck size={13} />
                </span>
                $10.00 to CloudAPI — Settled
                <IconExternal size={13} className="ml-auto text-zinc-600 transition-colors group-hover:text-zinc-300" />
              </p>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                An honest agent payment inside every limit. Settled onchain in seconds.
              </p>
            </a>
            <a
              href={`https://explorer.testnet.chain.robinhood.com/tx/${drainTx.hash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring group rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5 transition-colors hover:border-rose-400/30"
            >
              <p className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/30">
                  <IconBan size={13} />
                </span>
                $500.00 drain — Blocked · $0 lost
                <IconExternal size={13} className="ml-auto text-zinc-600 transition-colors group-hover:text-zinc-300" />
              </p>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                A prompt-injected drain attempt reverted by the contract itself. No human in the loop.
              </p>
            </a>
          </div>

          <div className="hairline-t flex flex-wrap items-center justify-between gap-3 px-6 py-4 sm:px-8">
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
            { value: '81/81', label: 'Tests pass', sub: 'Unit, fuzz & invariant suites' },
            { value: '100%', label: 'Coverage', sub: 'Lines, branches & functions' },
            { value: 'Verified', label: 'Blockscout', sub: 'Exact-match contract source' },
          ].map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => navigate('security')}
              className="focus-ring card group px-6 py-6 text-left transition-colors hover:border-white/20"
            >
              <p className="tnum text-3xl font-bold tracking-tight text-zinc-50">{s.value}</p>
              <p className="mt-1 text-sm font-semibold text-zinc-200">{s.label}</p>
              <p className="mt-0.5 text-sm text-zinc-500">{s.sub}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
