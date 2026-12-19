# GuardRailPay Frontend

Single-page interactive demo for the GuardRailPay vault on Robinhood Chain
Testnet (chain ID 46630).

- **Read-only proof mode** works with no wallet: live onchain state plus the
  verified proof timeline (honest payment, blocked attacks, freeze, blocked
  payment while frozen, owner withdrawal while frozen).
- **Interactive console** with a connected wallet: fund the vault with test
  mUSDG, set the agent policy (per-transaction cap, rolling 24h velocity cap,
  allowlist, expiry, guardian), run honest vs rogue agent simulations with
  live `checkPolicy` pre-flight, EIP-712 signed payment intents, and the
  emergency kill-switch.
- The agent acts through a browser-local session key (testnet demo key only),
  mirroring how an autonomous agent spends inside its onchain policy.

Stack: Vite + React + TypeScript + viem + Tailwind CSS. ABIs are exported
from the frozen `v1-abi-freeze` build artifacts.

```bash
npm install
npm run dev    # local development
npm run build  # production build (dist/)
```
