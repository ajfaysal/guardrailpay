import { useEffect, useState } from 'react';
import { EXPLORER, LICENSE_URL, REPO_URL, SECURITY_URL, VAULT, MOCK_USDG, addrUrl, fmtInt, shortAddr, txUrl } from '../lib/chain';
import { useWallet, type Route } from '../lib/wallet';
import { IconAlert, IconCheck, IconCross, IconExternal, IconFlask, IconGithub, IconGrid, IconMenu, IconShield, IconVault, IconWallet, IconX, LogoMark } from './icons';

const TABS: { route: Route; label: string; icon: (p: { size?: number; className?: string }) => React.ReactNode }[] = [
  { route: 'overview', label: 'Overview', icon: (p) => <IconGrid {...p} /> },
  { route: 'simulator', label: 'Simulator', icon: (p) => <IconFlask {...p} /> },
  { route: 'vault', label: 'Vault', icon: (p) => <IconVault {...p} /> },
  { route: 'security', label: 'Security', icon: (p) => <IconShield {...p} /> },
];

function BlockPill({ className = '' }: { className?: string }) {
  const { demo } = useWallet();
  return (
    <span className={`badge badge-slate ${className}`} title="Robinhood Chain Testnet — live block height">
      <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
      <span className="tnum font-mono">
        {demo.block !== undefined ? `#${fmtInt(demo.block)}` : 'connecting…'}
      </span>
    </span>
  );
}

export function TopBar() {
  const { route, navigate, owner, walletName, setModalOpen, disconnect } = useWallet();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close the drawer on route change / Escape; lock body scroll while open.
  useEffect(() => {
    setDrawerOpen(false);
  }, [route]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-[#06070a]/85 backdrop-blur-md">
        <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-5 sm:px-8">
          <button type="button" onClick={() => navigate('overview')} className="focus-ring flex shrink-0 items-center gap-2.5 rounded-lg" aria-label="GuardRailPay home">
            <LogoMark size={32} />
            <span className="font-display text-[17px] font-bold text-zinc-50">GuardRailPay</span>
          </button>

          {/* desktop: centered floating pill nav */}
          <nav
            className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.03] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] md:flex"
            aria-label="Primary"
          >
            {TABS.map((t) => (
              <button
                key={t.route}
                type="button"
                onClick={() => navigate(t.route)}
                aria-current={route === t.route ? 'page' : undefined}
                className={`focus-ring rounded-full px-4 py-1.5 text-sm font-medium transition-colors duration-[140ms] ${
                  route === t.route ? 'bg-white/[0.1] text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden lg:inline-flex">
              <BlockPill />
            </span>
            {owner ? (
              <>
                <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span className="tnum font-mono">{shortAddr(owner)}</span>
                  <span className="text-zinc-400">{walletName}</span>
                </span>
                <button type="button" onClick={disconnect} className="btn btn-ghost btn-sm hidden sm:inline-flex">
                  Disconnect
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setModalOpen(true)} className="btn btn-primary btn-sm">
                <IconWallet size={15} />
                Connect Wallet
              </button>
            )}
            {/* mobile hamburger */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="focus-ring flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-100 transition-colors hover:bg-white/10 md:hidden"
            >
              <IconMenu size={20} />
            </button>
          </div>
        </div>
      </header>

      {/* mobile navigation drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button type="button" aria-label="Close menu" className="drawer-backdrop absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <div className="drawer-in absolute top-0 right-0 flex h-full w-[82vw] max-w-xs flex-col border-l border-white/10 bg-[#0b0c10]/92 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between px-5 pt-5">
              <span className="flex items-center gap-2.5">
                <LogoMark size={28} />
                <span className="font-display text-base font-bold text-zinc-50">GuardRailPay</span>
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="focus-ring flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-100 transition-colors hover:bg-white/10"
              >
                <IconX size={17} />
              </button>
            </div>

            <div className="px-5 pt-4">
              <BlockPill />
              <p className="mt-2 text-xs text-zinc-400">Robinhood Chain Testnet · Chain 46630</p>
            </div>

            <nav className="mt-5 flex flex-col gap-1 px-3" aria-label="Pages">
              {TABS.map((t) => {
                const active = route === t.route;
                return (
                  <button
                    key={t.route}
                    type="button"
                    onClick={() => navigate(t.route)}
                    aria-current={active ? 'page' : undefined}
                    className={`focus-ring flex items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-medium transition-colors duration-[140ms] ${
                      active ? 'bg-white/[0.08] text-zinc-50' : 'text-zinc-300 hover:bg-white/[0.04] hover:text-zinc-50'
                    }`}
                  >
                    <span className={active ? 'text-emerald-300' : 'text-zinc-400'}>{t.icon({ size: 19 })}</span>
                    {t.label}
                    {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto border-t border-white/[0.08] px-5 py-5">
              <div className="flex flex-col gap-1">
                <a
                  href={addrUrl(VAULT)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring flex items-center gap-2.5 rounded-lg px-1 py-2 text-sm font-medium text-zinc-300 transition-colors hover:text-zinc-50"
                >
                  <IconExternal size={15} className="text-zinc-400" /> Blockscout · Vault
                </a>
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring flex items-center gap-2.5 rounded-lg px-1 py-2 text-sm font-medium text-zinc-300 transition-colors hover:text-zinc-50"
                >
                  <IconGithub size={15} className="text-zinc-400" /> GitHub
                </a>
              </div>
              {owner ? (
                <button type="button" onClick={disconnect} className="btn btn-ghost mt-4 w-full">
                  Disconnect {shortAddr(owner)}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setModalOpen(true);
                  }}
                  className="btn btn-primary mt-4 w-full"
                >
                  <IconWallet size={15} /> Connect Wallet
                </button>
              )}
              <p className="mt-4 text-center text-[11px] text-zinc-400">
                Explorer: <span className="font-mono">{EXPLORER.replace('https://', '')}</span>
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function WrongChainBanner() {
  const { owner, walletChainId, switchNetwork } = useWallet();
  if (!owner || walletChainId === null || walletChainId === 46630) return null;
  return (
    <div className="border-b border-amber-400/20 bg-amber-400/[0.06]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
        <p className="flex items-center gap-2 text-sm text-amber-200">
          <IconAlert size={16} className="shrink-0" />
          Your wallet is on chain {walletChainId.toLocaleString('en-US')}. GuardRailPay runs on Robinhood Chain Testnet (46630).
        </p>
        <button type="button" onClick={() => void switchNetwork()} className="btn btn-secondary btn-sm">
          Switch to Robinhood Chain Testnet (46630)
        </button>
      </div>
    </div>
  );
}

export function Footer() {
  const links = [
    { label: 'GitHub', href: REPO_URL },
    { label: 'SECURITY.md', href: SECURITY_URL },
    { label: 'MIT License', href: LICENSE_URL },
    { label: 'Blockscout · Vault', href: addrUrl(VAULT) },
    { label: 'Blockscout · MockUSDG', href: addrUrl(MOCK_USDG) },
  ];
  return (
    <footer className="hairline-t mt-24 pb-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 pt-10 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="flex items-center gap-2.5">
            <LogoMark size={26} />
            <span className="font-display text-sm font-bold text-zinc-50">GuardRailPay</span>
            <span className="text-sm text-zinc-400">Give AI agents a budget, not your wallet.</span>
          </span>
          <nav className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Footer">
            {links.map((l) => (
              <a
                key={l.label}
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                className="focus-ring inline-flex items-center gap-1 rounded text-sm font-medium text-zinc-400 transition-colors hover:text-zinc-50"
              >
                {l.label}
                <IconExternal size={12} className="text-zinc-500" />
              </a>
            ))}
          </nav>
        </div>
        <p className="text-xs leading-relaxed text-zinc-400">
          Live on Robinhood Chain Testnet (Chain 46630) with test USDG. Non-custodial: owners keep full control of funds at all times,
          including while the vault is frozen. Built by DevFaysal.
        </p>
      </div>
    </footer>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useWallet();
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[80] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:items-end" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="toast-in pointer-events-auto w-full max-w-sm rounded-2xl border border-white/10 bg-[#17171c] p-4 shadow-2xl"
          role="status"
        >
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                t.kind === 'success'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : t.kind === 'blocked'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-white/[0.08] text-zinc-300'
              }`}
            >
              {t.kind === 'success' ? <IconCheck size={13} /> : t.kind === 'blocked' ? <IconCross size={13} /> : <IconAlert size={13} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-zinc-50">{t.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">{t.copy}</p>
              {t.hash && (
                <a href={txUrl(t.hash)} target="_blank" rel="noopener noreferrer" className="ext-link mt-1 inline-flex items-center gap-1 text-[13px]">
                  View transaction <IconExternal size={12} />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <IconCross size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
