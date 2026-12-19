import { LICENSE_URL, REPO_URL, SECURITY_URL, VAULT, MOCK_USDG, addrUrl, shortAddr, txUrl } from '../lib/chain';
import { useWallet, type Route } from '../lib/wallet';
import { IconAlert, IconCheck, IconCross, IconExternal, IconFlask, IconGrid, IconShield, IconVault, IconWallet, LogoMark } from './icons';

const TABS: { route: Route; label: string; icon: (p: { size?: number; className?: string }) => React.ReactNode }[] = [
  { route: 'overview', label: 'Overview', icon: (p) => <IconGrid {...p} /> },
  { route: 'simulator', label: 'Simulator', icon: (p) => <IconFlask {...p} /> },
  { route: 'vault', label: 'Vault', icon: (p) => <IconVault {...p} /> },
  { route: 'security', label: 'Security', icon: (p) => <IconShield {...p} /> },
];

export function TopBar() {
  const { route, navigate, owner, walletName, setModalOpen, disconnect } = useWallet();
  return (
    <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-[#09090b]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <button type="button" onClick={() => navigate('overview')} className="focus-ring flex items-center gap-2.5 rounded-lg" aria-label="GuardRailPay home">
          <LogoMark size={32} />
          <span className="text-[17px] font-bold tracking-tight text-zinc-50">GuardRailPay</span>
        </button>

        <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
          {TABS.map((t) => (
            <button
              key={t.route}
              type="button"
              onClick={() => navigate(t.route)}
              aria-current={route === t.route ? 'page' : undefined}
              className={`focus-ring rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                route === t.route ? 'bg-white/[0.08] text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {owner ? (
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span className="font-mono tnum">{shortAddr(owner)}</span>
              <span className="text-zinc-500">{walletName}</span>
            </span>
            <button type="button" onClick={disconnect} className="btn btn-ghost btn-sm">
              Disconnect
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setModalOpen(true)} className="btn btn-primary btn-sm">
            <IconWallet size={15} />
            Connect Wallet
          </button>
        )}
      </div>
    </header>
  );
}

export function BottomTabBar() {
  const { route, navigate } = useWallet();
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/[0.08] bg-[#0c0c0f]/95 backdrop-blur-md md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <div className="grid grid-cols-4">
        {TABS.map((t) => {
          const active = route === t.route;
          return (
            <button
              key={t.route}
              type="button"
              onClick={() => navigate(t.route)}
              aria-current={active ? 'page' : undefined}
              className={`focus-ring flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors ${
                active ? 'text-zinc-50' : 'text-zinc-500'
              }`}
            >
              <span className={active ? 'text-emerald-300' : 'text-zinc-500'}>{t.icon({ size: 20 })}</span>
              {t.label}
            </button>
          );
        })}
      </div>
    </nav>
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
    <footer className="hairline-t mt-24 pb-28 md:pb-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 pt-10 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="flex items-center gap-2.5">
            <LogoMark size={26} />
            <span className="text-sm font-bold tracking-tight text-zinc-50">GuardRailPay</span>
            <span className="text-sm text-zinc-500">Give AI agents a budget, not your wallet.</span>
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
                <IconExternal size={12} className="text-zinc-600" />
              </a>
            ))}
          </nav>
        </div>
        <p className="text-xs leading-relaxed text-zinc-600">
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
    <div className="pointer-events-none fixed inset-x-4 bottom-24 z-[80] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:items-end md:bottom-6" aria-live="polite">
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
              className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <IconCross size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
