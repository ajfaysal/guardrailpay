import { useEffect, useState } from 'react';
import { DAPP_URL, MOBILE_DEEP_LINKS, type DiscoveredWallet } from '../lib/chain';
import { legacyProvider, useWallet } from '../lib/wallet';
import {
  IconCoinbase,
  IconCopy,
  IconFingerprint,
  IconMetaMask,
  IconOkx,
  IconPhantom,
  IconQr,
  IconRainbow,
  IconTrust,
  IconWallet,
  IconX,
} from './icons';

interface MainWallet {
  key: string;
  name: string;
  rdns: string[];
  match: RegExp;
  icon: React.ReactNode;
  deepLink: string;
  tile: string;
}

const deepLink = (name: string) => MOBILE_DEEP_LINKS.find((w) => w.name === name)?.url ?? DAPP_URL;

const MAIN_WALLETS: MainWallet[] = [
  { key: 'metamask', name: 'MetaMask', rdns: ['io.metamask'], match: /metamask/i, icon: <IconMetaMask size={26} />, deepLink: deepLink('MetaMask'), tile: 'bg-[#F6851B]/10 ring-[#F6851B]/25' },
  { key: 'trust', name: 'Trust Wallet', rdns: ['com.trustwallet.app'], match: /trust/i, icon: <IconTrust size={26} />, deepLink: deepLink('Trust Wallet'), tile: 'bg-[#3375BB]/10 ring-[#3375BB]/30' },
  { key: 'coinbase', name: 'Coinbase', rdns: ['com.coinbase.wallet'], match: /coinbase/i, icon: <IconCoinbase size={26} />, deepLink: deepLink('Coinbase Wallet'), tile: 'bg-[#0052FF]/10 ring-[#0052FF]/30' },
  { key: 'phantom', name: 'Phantom', rdns: ['app.phantom'], match: /phantom/i, icon: <IconPhantom size={26} />, deepLink: deepLink('Phantom'), tile: 'bg-[#AB9FF2]/10 ring-[#AB9FF2]/30' },
  { key: 'okx', name: 'OKX Wallet', rdns: ['com.okex.wallet'], match: /okx|okex/i, icon: <IconOkx size={26} />, deepLink: deepLink('OKX Wallet'), tile: 'bg-white/[0.06] ring-white/20' },
  { key: 'rainbow', name: 'Rainbow', rdns: ['me.rainbow'], match: /rainbow/i, icon: <IconRainbow size={26} />, deepLink: deepLink('Rainbow'), tile: 'bg-white/[0.06] ring-white/20' },
];

function matchMain(w: MainWallet, discovered: DiscoveredWallet[]): DiscoveredWallet | undefined {
  return discovered.find((d) => w.rdns.includes(d.rdns) || w.match.test(d.name));
}

function WalletRow({
  icon,
  name,
  sub,
  badge,
  onClick,
  busy,
}: {
  icon: React.ReactNode;
  name: string;
  sub?: string;
  badge?: string;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="focus-ring flex w-full items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-left transition-colors duration-[140ms] hover:border-white/20 hover:bg-white/[0.05] disabled:opacity-60"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06] text-zinc-200">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-sm leading-snug font-semibold text-zinc-50">
          {name}
          {badge && (
            <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">{badge}</span>
          )}
        </span>
        {sub && <span className="mt-0.5 block text-xs leading-relaxed text-zinc-400">{sub}</span>}
      </span>
      {busy && <span className="shrink-0 text-xs font-medium text-zinc-400">Connecting…</span>}
    </button>
  );
}

export default function ConnectModal() {
  const {
    modalOpen,
    setModalOpen,
    discovered,
    connecting,
    connectWith,
    connectCoinbase,
    connectWalletConnect,
    walletConnectAvailable,
    copyText,
    navigate,
  } = useWallet();
  const [legacy, setLegacy] = useState<ReturnType<typeof legacyProvider>>(null);

  useEffect(() => {
    if (modalOpen) setLegacy(legacyProvider());
  }, [modalOpen]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalOpen, setModalOpen]);

  if (!modalOpen) return null;

  const busy = connecting !== null;
  const otherDetected = discovered.filter((d) => !MAIN_WALLETS.some((m) => matchMain(m, [d])));

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Connect a wallet">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setModalOpen(false)} />
      <div className="modal-in relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-[#111114] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_24px_64px_rgba(0,0,0,0.6)] sm:rounded-3xl">
        <div className="mb-1 flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-50">Connect a wallet</h2>
            <p className="mt-1 text-sm text-zinc-400">Robinhood Chain Testnet (46630) is added automatically.</p>
          </div>
          <button
            type="button"
            onClick={() => setModalOpen(false)}
            aria-label="Close wallet modal"
            className="focus-ring flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <IconX size={17} />
          </button>
        </div>

        {/* main wallets — always visible at the top */}
        <p className="mt-5 mb-2.5 text-xs font-semibold tracking-[0.08em] text-zinc-400 uppercase">Main Wallets</p>
        <div className="grid grid-cols-2 gap-2">
          {MAIN_WALLETS.map((w) => {
            const detected = matchMain(w, discovered);
            const tileBusy = connecting === (detected?.name ?? w.name);
            const inner = (
              <>
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ${w.tile}`}>
                  {detected?.icon ? <img src={detected.icon} alt="" className="h-7 w-7 rounded-md" /> : w.icon}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-zinc-50">{w.name}</span>
                  <span className="block text-[11px] text-zinc-400">
                    {tileBusy ? 'Connecting…' : detected ? 'Detected · tap to connect' : 'Open in app'}
                  </span>
                </span>
              </>
            );
            const cls =
              'focus-ring flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-3 py-3 text-left transition-colors duration-[140ms] hover:border-white/20 hover:bg-white/[0.05] disabled:opacity-60';
            return detected ? (
              <button
                key={w.key}
                type="button"
                disabled={busy}
                onClick={() => void connectWith(detected.provider, detected.name, detected.rdns)}
                className={cls}
              >
                {inner}
              </button>
            ) : (
              <a key={w.key} href={w.deepLink} target="_blank" rel="noopener noreferrer" className={cls}>
                {inner}
              </a>
            );
          })}
        </div>

        {/* middle section */}
        <div className="mt-5 space-y-2 border-t border-white/[0.08] pt-5">
          {walletConnectAvailable && (
            <WalletRow
              icon={<IconQr size={20} />}
              name="All Wallets (WalletConnect)"
              badge="300+"
              sub="QR code & 300+ mobile wallets"
              busy={connecting === 'WalletConnect'}
              onClick={() => void connectWalletConnect()}
            />
          )}

          <WalletRow
            icon={<IconFingerprint size={20} />}
            name="Web Passkey Smart Wallet"
            sub="Coinbase Smart Wallet — sign in with a passkey, no extension needed"
            busy={connecting === 'Coinbase Smart Wallet'}
            onClick={() => void connectCoinbase()}
          />

          {otherDetected.map((w) => (
            <WalletRow
              key={w.uuid}
              icon={w.icon ? <img src={w.icon} alt="" className="h-7 w-7 rounded-md" /> : <IconWallet size={20} />}
              name={w.name}
              sub="Detected in this browser"
              busy={connecting === w.name}
              onClick={() => void connectWith(w.provider, w.name, w.rdns)}
            />
          ))}

          {legacy && discovered.length === 0 && (
            <WalletRow
              icon={<IconWallet size={20} />}
              name="Browser / Injected Wallet"
              sub="window.ethereum"
              busy={connecting === 'Browser Wallet'}
              onClick={() => void connectWith(legacy, 'Browser Wallet')}
            />
          )}

          <button
            type="button"
            onClick={() => void copyText(DAPP_URL, 'dApp URL copied — paste it into your wallet browser.')}
            className="focus-ring flex w-full items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-left transition-colors duration-[140ms] hover:border-white/20 hover:bg-white/[0.05]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-zinc-200">
              <IconCopy size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-zinc-50">Copy dApp URL for Other Wallet Browsers</span>
              <span className="mt-0.5 block truncate font-mono text-xs text-zinc-400">{DAPP_URL}</span>
            </span>
          </button>
        </div>

        <div className="mt-5 text-center">
          <button
            type="button"
            onClick={() => {
              setModalOpen(false);
              navigate('simulator');
            }}
            className="focus-ring rounded text-sm font-medium text-zinc-400 underline decoration-white/20 underline-offset-4 transition-colors hover:text-zinc-100"
          >
            Continue in Live Simulation Mode (No Wallet Needed)
          </button>
        </div>

        {busy && <p className="mt-4 text-center text-xs text-zinc-400">Approve the connection in your wallet…</p>}
      </div>
    </div>
  );
}
