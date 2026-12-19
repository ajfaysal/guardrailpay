import { WalletProvider, useWallet } from './lib/wallet';
import { BottomTabBar, Footer, Toasts, TopBar, WrongChainBanner } from './components/Chrome';
import ConnectModal from './components/ConnectModal';
import Overview from './pages/Overview';
import Simulator from './pages/Simulator';
import Vault from './pages/Vault';
import Security from './pages/Security';

function Page() {
  const { route } = useWallet();
  return (
    <main key={route} className="page-in">
      {route === 'overview' && <Overview />}
      {route === 'simulator' && <Simulator />}
      {route === 'vault' && <Vault />}
      {route === 'security' && <Security />}
    </main>
  );
}

export default function App() {
  return (
    <WalletProvider>
      <div className="min-h-dvh overflow-x-hidden bg-[#09090b] text-zinc-50">
        <TopBar />
        <WrongChainBanner />
        <Page />
        <Footer />
        <BottomTabBar />
        <ConnectModal />
        <Toasts />
      </div>
    </WalletProvider>
  );
}
