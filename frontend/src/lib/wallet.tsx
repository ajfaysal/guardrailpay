import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createWalletClient,
  custom,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
  CHAIN_ID_HEX,
  DAPP_URL,
  DEMO_AGENT,
  DEMO_OWNER,
  RPC_URL,
  decodeRevert,
  ensureRobinhoodChain,
  isUserRejection,
  readVaultState,
  robinhoodTestnet,
  shortAddr,
  type DiscoveredWallet,
  type Eip1193Provider,
  type VaultState,
} from './chain';

export interface Toast {
  id: number;
  kind: 'success' | 'blocked' | 'info';
  title: string;
  copy: string;
  hash?: string;
}

export type Route = 'overview' | 'simulator' | 'vault' | 'security';

interface WalletContextValue {
  route: Route;
  navigate: (r: Route) => void;
  discovered: DiscoveredWallet[];
  owner: Address | null;
  walletName: string;
  walletChainId: number | null;
  walletClient: WalletClient | null;
  connecting: string | null;
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  connectWith: (provider: Eip1193Provider, name: string, rdns?: string) => Promise<void>;
  connectCoinbase: () => Promise<void>;
  connectWalletConnect: () => Promise<void>;
  walletConnectAvailable: boolean;
  disconnect: () => void;
  switchNetwork: () => Promise<void>;
  agentAccount: PrivateKeyAccount | null;
  regenerateAgent: () => void;
  toasts: Toast[];
  pushToast: (kind: Toast['kind'], title: string, copy: string, hash?: string) => void;
  dismissToast: (id: number) => void;
  copyText: (text: string, successCopy: string) => Promise<void>;
  demo: VaultState;
  refreshDemo: () => Promise<void>;
  mine: VaultState;
  refreshMine: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider');
  return ctx;
}

const WC_PROJECT_ID = (import.meta.env.VITE_WC_PROJECT_ID as string | undefined)?.trim() || '';

function routeFromHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  if (h === 'simulator' || h === 'proof') return 'simulator';
  if (h === 'vault' || h === 'console' || h === 'killswitch') return 'vault';
  if (h === 'security' || h === 'how' || h === 'roadmap') return 'security';
  return 'overview';
}

function useDiscoveredWallets(): DiscoveredWallet[] {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  useEffect(() => {
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193Provider }>).detail;
      if (!detail?.info?.uuid || !detail.provider) return;
      setWallets((prev) => {
        if (prev.some((w) => w.uuid === detail.info.uuid)) return prev;
        return [...prev, { uuid: detail.info.uuid, name: detail.info.name, icon: detail.info.icon, rdns: detail.info.rdns, provider: detail.provider }];
      });
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, []);
  return wallets;
}

export function legacyProvider(): Eip1193Provider | null {
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  return eth ?? null;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const discovered = useDiscoveredWallets();
  const [route, setRoute] = useState<Route>(() => routeFromHash());
  const [modalOpen, setModalOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [owner, setOwner] = useState<Address | null>(null);
  const [walletName, setWalletName] = useState('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const activeProvider = useRef<Eip1193Provider | null>(null);

  const [agentAccount, setAgentAccount] = useState<PrivateKeyAccount | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const [demo, setDemo] = useState<VaultState>({});
  const [mine, setMine] = useState<VaultState>({});

  /* routing */
  useEffect(() => {
    const onHash = () => {
      setRoute(routeFromHash());
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((r: Route) => {
    const target = r === 'overview' ? '#/' : `#/${r}`;
    if (window.location.hash === target) {
      setRoute(r);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } else {
      window.location.hash = target;
    }
  }, []);

  /* toasts */
  const pushToast = useCallback((kind: Toast['kind'], title: string, copy: string, hash?: string) => {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, kind, title, copy, hash }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 8000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const copyText = useCallback(
    async (text: string, successCopy: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      pushToast('success', 'Copied!', successCopy);
    },
    [pushToast],
  );

  /* agent session key (browser-local) */
  useEffect(() => {
    let key = localStorage.getItem('grp-agent-key') as Hex | null;
    if (!key) {
      key = generatePrivateKey();
      localStorage.setItem('grp-agent-key', key);
    }
    setAgentAccount(privateKeyToAccount(key));
  }, []);

  const regenerateAgent = useCallback(() => {
    const key = generatePrivateKey();
    localStorage.setItem('grp-agent-key', key);
    setAgentAccount(privateKeyToAccount(key));
    pushToast('info', 'New agent session key generated', 'The previous agent key was replaced in this browser. Register a policy for the new agent address to continue.');
  }, [pushToast]);

  /* chain state */
  const refreshDemo = useCallback(async () => {
    try {
      setDemo(await readVaultState(DEMO_OWNER, DEMO_AGENT));
    } catch {
      /* keep last known state */
    }
  }, []);

  const refreshMine = useCallback(async () => {
    if (!owner || !agentAccount) return;
    try {
      setMine(await readVaultState(owner, agentAccount.address));
    } catch {
      /* keep last known state */
    }
  }, [owner, agentAccount]);

  useEffect(() => {
    void refreshDemo();
    const t = window.setInterval(() => void refreshDemo(), 9000);
    return () => window.clearInterval(t);
  }, [refreshDemo]);

  useEffect(() => {
    void refreshMine();
    if (!owner) return;
    const t = window.setInterval(() => void refreshMine(), 9000);
    return () => window.clearInterval(t);
  }, [refreshMine, owner]);

  /* wallet connect */
  const attachProviderListeners = useCallback(
    (provider: Eip1193Provider) => {
      if (!provider.on) return;
      provider.on('accountsChanged', ((accounts: string[]) => {
        if (!accounts.length) {
          setOwner(null);
          setWalletClient(null);
          pushToast('info', 'Wallet disconnected', 'Your wallet disconnected. Live simulation mode still works without a wallet.');
        } else {
          setOwner(accounts[0] as Address);
        }
      }) as never);
      provider.on('chainChanged', ((cid: string) => setWalletChainId(parseInt(cid, 16))) as never);
      provider.on('disconnect', (() => {
        setOwner(null);
        setWalletClient(null);
        setWalletChainId(null);
      }) as never);
    },
    [pushToast],
  );

  const finishConnect = useCallback(
    async (provider: Eip1193Provider, name: string, account: string, rdns?: string) => {
      let chainNote: string | null = null;
      try {
        await ensureRobinhoodChain(provider);
      } catch (e) {
        chainNote = e instanceof Error ? e.message : 'Could not switch to Robinhood Chain Testnet automatically.';
      }
      const wc = createWalletClient({ chain: robinhoodTestnet, transport: custom(provider as never) });
      let cid: number | null = null;
      try {
        cid = await wc.getChainId();
      } catch {
        cid = null;
      }
      activeProvider.current = provider;
      attachProviderListeners(provider);
      setOwner(account as Address);
      setWalletName(name);
      setWalletChainId(cid);
      setWalletClient(wc);
      if (rdns) localStorage.setItem('grp-wallet-rdns', rdns);
      setModalOpen(false);
      if (chainNote) {
        pushToast('blocked', 'Connected — wrong network', `${name} · ${shortAddr(account)} connected. ${chainNote}`);
      } else {
        pushToast('success', 'Wallet connected', `${name} · ${shortAddr(account)} is on Robinhood Chain Testnet (46630).`);
      }
    },
    [attachProviderListeners, pushToast],
  );

  const connectWith = useCallback(
    async (provider: Eip1193Provider, name: string, rdns?: string) => {
      setConnecting(name);
      try {
        const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
        if (!accounts.length) throw new Error('No account was shared by the wallet. Unlock your wallet and try again.');
        await finishConnect(provider, name, accounts[0], rdns);
      } catch (e) {
        if (isUserRejection(e)) {
          pushToast('blocked', 'Connection rejected', 'You rejected the connection in your wallet. Nothing was shared — tap Connect Wallet to try again.');
        } else if (e instanceof Error && /account|wallet/i.test(e.message)) {
          pushToast('blocked', 'Could not connect', e.message);
        } else {
          pushToast('blocked', 'Could not connect', decodeRevert(e).copy);
        }
      } finally {
        setConnecting(null);
      }
    },
    [finishConnect, pushToast],
  );

  const connectCoinbase = useCallback(async () => {
    setConnecting('Coinbase Smart Wallet');
    try {
      const { createCoinbaseWalletSDK } = await import('@coinbase/wallet-sdk');
      const sdk = createCoinbaseWalletSDK({
        appName: 'GuardRailPay',
        appLogoUrl: undefined,
        appChainIds: [46630],
        preference: { options: 'smartWalletOnly' },
      });
      const provider = sdk.getProvider() as unknown as Eip1193Provider;
      const accounts = (await Promise.race([
        provider.request({ method: 'eth_requestAccounts' }),
        new Promise((_, reject) => window.setTimeout(() => reject(new Error('smart-wallet-timeout')), 90_000)),
      ])) as string[];
      if (!accounts.length) throw new Error('Coinbase Smart Wallet did not share an account. Complete the passkey sign-in and try again.');
      await finishConnect(provider, 'Coinbase Smart Wallet', accounts[0]);
    } catch (e) {
      if (isUserRejection(e)) {
        pushToast('blocked', 'Connection rejected', 'The Coinbase Smart Wallet sign-in was cancelled. Nothing was shared.');
      } else {
        pushToast(
          'blocked',
          'Smart Wallet unavailable',
          'Coinbase Smart Wallet could not complete sign-in here (passkey accounts do not support Robinhood Chain Testnet yet). Live simulation works now — connect any other wallet to broadcast.',
        );
      }
    } finally {
      setConnecting(null);
    }
  }, [finishConnect, pushToast]);

  const connectWalletConnect = useCallback(async () => {
    if (!WC_PROJECT_ID) {
      pushToast('info', 'WalletConnect not configured', 'Set VITE_WC_PROJECT_ID (free at cloud.reown.com) to enable the 300+ wallet QR flow.');
      return;
    }
    setConnecting('WalletConnect');
    try {
      const { EthereumProvider } = await import('@walletconnect/ethereum-provider');
      const provider = await EthereumProvider.init({
        projectId: WC_PROJECT_ID,
        chains: [46630],
        rpcMap: { 46630: RPC_URL },
        showQrModal: true,
        metadata: {
          name: 'GuardRailPay',
          description: 'Non-custodial USDG spending firewall for AI agents on Robinhood Chain.',
          url: DAPP_URL,
          icons: ['https://ajfaysal.github.io/guardrailpay/favicon.svg'],
        },
      });
      await provider.enable();
      const accounts = (await provider.request({ method: 'eth_accounts' })) as string[];
      if (!accounts.length) throw new Error('WalletConnect did not share an account.');
      await finishConnect(provider as unknown as Eip1193Provider, 'WalletConnect', accounts[0]);
    } catch (e) {
      if (isUserRejection(e)) {
        pushToast('blocked', 'Connection rejected', 'The WalletConnect pairing was cancelled. Nothing was shared.');
      } else {
        pushToast('blocked', 'WalletConnect failed', e instanceof Error ? e.message : 'The WalletConnect session could not start. Try again or pick another wallet.');
      }
    } finally {
      setConnecting(null);
    }
  }, [finishConnect, pushToast]);

  const disconnect = useCallback(() => {
    const provider = activeProvider.current;
    if (provider?.disconnect) {
      try {
        void provider.disconnect();
      } catch {
        /* ignore */
      }
    }
    setOwner(null);
    setWalletClient(null);
    setWalletChainId(null);
    setWalletName('');
    activeProvider.current = null;
    localStorage.removeItem('grp-wallet-rdns');
    pushToast('info', 'Disconnected', 'Wallet disconnected. Live RPC simulation mode is still fully available.');
  }, [pushToast]);

  const switchNetwork = useCallback(async () => {
    const provider = activeProvider.current ?? legacyProvider();
    if (!provider) {
      setModalOpen(true);
      return;
    }
    try {
      await ensureRobinhoodChain(provider);
      const cid = (await provider.request({ method: 'eth_chainId' })) as string;
      setWalletChainId(parseInt(cid, 16));
      pushToast('success', 'Network switched', 'You are now on Robinhood Chain Testnet (46630).');
    } catch (e) {
      pushToast('blocked', 'Network switch failed', e instanceof Error ? e.message : decodeRevert(e).copy);
    }
  }, [pushToast]);

  /* silent reconnect for a previously used EIP-6963 wallet */
  useEffect(() => {
    const rdns = localStorage.getItem('grp-wallet-rdns');
    if (!rdns || owner) return;
    const found = discovered.find((w) => w.rdns === rdns);
    if (!found) return;
    void (async () => {
      try {
        const accounts = (await found.provider.request({ method: 'eth_accounts' })) as string[];
        if (!accounts.length) return;
        const wc = createWalletClient({ chain: robinhoodTestnet, transport: custom(found.provider as never) });
        const cid = await wc.getChainId();
        activeProvider.current = found.provider;
        attachProviderListeners(found.provider);
        setOwner(accounts[0] as Address);
        setWalletName(found.name);
        setWalletChainId(cid);
        setWalletClient(wc);
      } catch {
        /* stay disconnected */
      }
    })();
  }, [discovered, owner, attachProviderListeners]);

  const value = useMemo<WalletContextValue>(
    () => ({
      route,
      navigate,
      discovered,
      owner,
      walletName,
      walletChainId,
      walletClient,
      connecting,
      modalOpen,
      setModalOpen,
      connectWith,
      connectCoinbase,
      connectWalletConnect,
      walletConnectAvailable: Boolean(WC_PROJECT_ID),
      disconnect,
      switchNetwork,
      agentAccount,
      regenerateAgent,
      toasts,
      pushToast,
      dismissToast,
      copyText,
      demo,
      refreshDemo,
      mine,
      refreshMine,
    }),
    [
      route, navigate, discovered, owner, walletName, walletChainId, walletClient, connecting,
      modalOpen, connectWith, connectCoinbase, connectWalletConnect, disconnect, switchNetwork,
      agentAccount, regenerateAgent, toasts, pushToast, dismissToast, copyText, demo, refreshDemo,
      mine, refreshMine,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export { CHAIN_ID_HEX };
