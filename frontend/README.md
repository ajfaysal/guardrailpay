# GuardRailPay — Demo Frontend

Status: **not started yet.** The demo dashboard is built only after the
smart contracts pass independent security review, so the UI integrates
against a frozen contract interface.

Planned scope (single-page dashboard, Robinhood Chain Testnet 46630):

- Wallet connect + network guard (chain ID 46630)
- Policy builder: per-tx cap, daily cap, target allowlist, session expiry
- Live simulations: "Honest agent pays $10" vs "Rogue agent tries $500 drain"
- Real-time transaction links to the testnet explorer, including reverted
  rogue attempts with decoded policy errors
- One-click kill-switch (pause / revoke) and owner withdrawal

The contract interface it will consume is defined in
`../contracts/AgentPolicyVault.sol` (`agentPay`, `checkPolicy`,
`remainingDailyAllowance`, `getPolicy`, and the `AgentPaid` event).
