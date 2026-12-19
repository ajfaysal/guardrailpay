import type { ReactNode } from 'react';
import { fmt, fmtInt, shortAddr, txUrl, addrUrl } from '../lib/chain';
import { useWallet } from '../lib/wallet';
import { IconCheck, IconCopy, IconCross, IconExternal } from './icons';

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`skeleton inline-block ${className}`} aria-hidden="true" />;
}

export function LiveBlockPill({ block, className = '' }: { block?: bigint; className?: string }) {
  return (
    <span className={`badge badge-slate ${className}`}>
      <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
      Robinhood Chain Testnet
      <span className="tnum font-mono text-zinc-400">
        {block !== undefined ? `#${fmtInt(block)}` : 'connecting…'}
      </span>
    </span>
  );
}

export function CopyButton({ text, label, className = '' }: { text: string; label?: string; className?: string }) {
  const { copyText } = useWallet();
  return (
    <button
      type="button"
      onClick={() => void copyText(text, label ?? 'Copied to clipboard.')}
      className={`focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white ${className}`}
      aria-label={`Copy ${text}`}
      title="Copy"
    >
      <IconCopy size={15} />
    </button>
  );
}

export function AddressLine({ address, label, explorer = true }: { address: string; label?: string; explorer?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2">
      <span className="truncate font-mono text-[13px] text-zinc-300" title={address}>
        {shortAddr(address)}
      </span>
      <CopyButton text={address} label={`${label ?? 'Address'} copied.`} />
      {explorer && (
        <a
          href={addrUrl(address)}
          target="_blank"
          rel="noopener noreferrer"
          className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
          aria-label="View on explorer"
          title="View on explorer"
        >
          <IconExternal size={15} />
        </a>
      )}
    </span>
  );
}

export function TxLink({ hash, children, className = '' }: { hash: string; children?: ReactNode; className?: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noopener noreferrer" className={`ext-link inline-flex items-center gap-1 ${className}`}>
      {children ?? 'View transaction'}
      <IconExternal size={13} />
    </a>
  );
}

export function AllowanceBar({ remaining, cap, label = 'Rolling 24h allowance' }: { remaining?: bigint; cap?: bigint; label?: string }) {
  const pct = remaining !== undefined && cap !== undefined && cap > 0n ? Math.min(100, Number((remaining * 10000n) / cap) / 100) : 0;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-xs font-semibold tracking-wide text-zinc-400 uppercase">{label}</span>
        <span className="tnum font-mono text-sm whitespace-nowrap text-zinc-200">
          {remaining !== undefined ? `$${fmt(remaining)}` : '—'}
          <span className="text-zinc-500"> / {cap !== undefined ? `$${fmt(cap)}` : '—'}</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="allowance-fill h-full rounded-full bg-emerald-400" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold tracking-[0.08em] text-zinc-500 uppercase">{label}</p>
      <p className="tnum mt-1 truncate text-base font-semibold text-zinc-50">{children}</p>
      {sub && <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

export function RailIcon({ pass }: { pass: boolean }) {
  return pass ? (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
      <IconCheck size={13} />
    </span>
  ) : (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/30">
      <IconCross size={13} />
    </span>
  );
}

export function Switch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-on={on} onClick={onToggle} className="switch" />
  );
}

export function SectionTitle({ eyebrow, title, sub }: { eyebrow?: string; title: string; sub?: string }) {
  return (
    <div className="mb-8">
      {eyebrow && <p className="mb-2 text-xs font-semibold tracking-[0.14em] text-emerald-300 uppercase">{eyebrow}</p>}
      <h2 className="text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">{title}</h2>
      {sub && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-zinc-400">{sub}</p>}
    </div>
  );
}
