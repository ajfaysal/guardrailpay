import { useEffect, useState } from 'react';
import { DAPP_URL, MOBILE_DEEP_LINKS } from '../lib/chain';
import { legacyProvider, useWallet } from '../lib/wallet';
import {
  IconChevronDown,
  IconCopy,
  IconFingerprint,
  IconQr,
  IconWallet,
  IconX,
  IconZap,
} from './icons';

function WalletRow({
  icon,
  name,
  sub,
  onClick,
  busy,
}: {
  icon: React.ReactNode;
  name: string;
  sub?: string;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="focus-ring flex w-full items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.05] disabled:opacity-60"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06] text-zinc-200">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-semibold text-zinc-50">{name}</span>
        {sub && <span className="block truncate text-xs text-zinc-500">{sub}</span>}
      </span>
      {busy && <span className="text-xs font-medium text-zinc-400">Connecting…</span>}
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
  const [moreOpen, setMoreOpen] = useState(false);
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

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Connect a wallet">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setModalOpen(false)} />
      <div className="modal-in relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-[#111114] p-6 shadow-2xl sm:rounded-3xl">
        <div className="mb-1 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-50">Connect a wallet</h2>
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

        <div className="mt-5 space-y-2">
          {walletConnectAvailable && (
            <WalletRow
              icon={<IconQr size={20} />}
              name="WalletConnect — All 300+ Wallets"
              sub="QR code & mobile wallets"
              busy={connecting === 'WalletConnect'}
              onClick={() => void connectWalletConnect()}
            />
          )}

          {discovered.map((w) => (
            <WalletRow
              key={w.uuid}
              icon={w.icon ? <img src={w.icon} alt="" className="h-7 w-7 rounded-md" /> : <IconWallet size={20} />}
              name={w.name}
              sub="Detected in this browser"
              busy={connecting === w.name}
              onClick={() => void connectWith(w.provider, w.name, w.rdns)}
            />
          ))}

          {legacy && (
            <WalletRow
              icon={<IconWallet size={20} />}
              name="Browser / Injected Wallet"
              sub="window.ethereum"
              busy={connecting === 'Browser Wallet'}
              onClick={() => void connectWith(legacy, 'Browser Wallet')}
            />
          )}

          <WalletRow
            icon={<IconFingerprint size={20} />}
            name="Passkey / Smart Wallet (Web)"
            sub="Coinbase Smart Wallet — no extension needed"
            busy={connecting === 'Coinbase Smart Wallet'}
            onClick={() => void connectCoinbase()}
          />

          <WalletRow
            icon={<IconZap size={20} />}
            name="Continue in Live RPC Simulation Mode"
            sub="No wallet needed — real Chain 46630 checks"
            onClick={() => {
              setModalOpen(false);
              navigate('simulator');
            }}
          />
        </div>

        <div className="mt-5 border-t border-white/[0.08] pt-4">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            className="focus-ring flex w-full items-center justify-between rounded-lg px-1 py-1 text-sm font-semibold text-zinc-200"
          >
            More Wallets / Mobile Apps
            <IconChevronDown size={16} className={`transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
          </button>
          {moreOpen && (
            <div className="mt-3">
              <p className="mb-3 text-xs leading-relaxed text-zinc-500">
                On a phone without a wallet extension, open this dApp inside your wallet app:
              </p>
              <div className="grid grid-cols-2 gap-2">
                {MOBILE_DEEP_LINKS.map((w) => (
                  <a
                    key={w.name}
                    href={w.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="focus-ring flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.05]"
                  >
                    <IconWallet size={16} className="shrink-0 text-zinc-400" />
                    <span className="truncate">{w.name}</span>
                  </a>
                ))}
                <button
                  type="button"
                  onClick={() => void copyText(DAPP_URL, 'dApp URL copied — paste it into your wallet browser.')}
                  className="focus-ring flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 text-left text-sm font-medium text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.05]"
                >
                  <IconCopy size={16} className="shrink-0 text-zinc-400" />
                  <span className="truncate">Copy dApp URL</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {busy && <p className="mt-4 text-center text-xs text-zinc-500">Approve the connection in your wallet…</p>}
      </div>
    </div>
  );
}
