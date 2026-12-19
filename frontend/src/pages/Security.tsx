import { MOCK_USDG, SECURITY_URL, VAULT, addrUrl } from '../lib/chain';
import { IconExternal, IconShieldCheck } from '../components/icons';
import { CopyButton, SectionTitle } from '../components/ui';

function ArchitectureDiagram() {
  return (
    <div className="card overflow-hidden p-6 sm:p-8">
      {/* mobile: vertical flow */}
      <svg viewBox="0 0 360 600" className="w-full sm:hidden" role="img" aria-label="Architecture: owner wallet funds the AgentPolicyVault, which enforces caps, allowlist and kill-switch before the agent session key can pay a merchant; blocked attacks revert with zero funds lost.">
        <defs>
          <marker id="arrM" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#71717a" />
          </marker>
          <marker id="arrMG" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#10b981" />
          </marker>
          <marker id="arrMR" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#f43f5e" />
          </marker>
        </defs>
        <rect x="55" y="8" width="250" height="72" rx="14" fill="#17171c" stroke="rgba(255,255,255,0.14)" />
        <text x="180" y="40" textAnchor="middle" fill="#fafafa" fontSize="17" fontWeight="600">Owner Wallet</text>
        <text x="180" y="62" textAnchor="middle" fill="#a1a1aa" fontSize="12.5">Sets policy · withdraws any time</text>
        <line x1="180" y1="84" x2="180" y2="112" stroke="#71717a" strokeWidth="2" markerEnd="url(#arrM)" />
        <text x="196" y="103" fill="#71717a" fontSize="11">funds</text>
        <rect x="30" y="118" width="300" height="196" rx="16" fill="rgba(16,185,129,0.05)" stroke="rgba(16,185,129,0.4)" />
        <text x="180" y="150" textAnchor="middle" fill="#6ee7b7" fontSize="18" fontWeight="700">AgentPolicyVault</text>
        <text x="180" y="171" textAnchor="middle" fill="#a1a1aa" fontSize="12.5">Every payment is checked onchain</text>
        {['Per-transaction cap', 'Rolling 24h bucket', 'Merchant allowlist', 'Kill-switch + guardian'].map((rail, i) => (
          <g key={rail}>
            <rect x="52" y={184 + i * 32} width="256" height="24" rx="6" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.09)" />
            <text x="180" y={200 + i * 32} textAnchor="middle" fill="#e4e4e7" fontSize="13">{rail}</text>
          </g>
        ))}
        <line x1="180" y1="318" x2="180" y2="346" stroke="#71717a" strokeWidth="2" markerEnd="url(#arrM)" />
        <text x="196" y="337" fill="#71717a" fontSize="11">pays via</text>
        <rect x="55" y="352" width="250" height="72" rx="14" fill="#17171c" stroke="rgba(255,255,255,0.14)" />
        <text x="180" y="384" textAnchor="middle" fill="#fafafa" fontSize="17" fontWeight="600">Agent</text>
        <text x="180" y="406" textAnchor="middle" fill="#a1a1aa" fontSize="12.5">Session key · EIP-712 intents</text>
        <path d="M130 428 C 110 452, 100 468, 96 486" fill="none" stroke="#10b981" strokeWidth="2" markerEnd="url(#arrMG)" />
        <path d="M230 428 C 250 452, 260 468, 264 486" fill="none" stroke="#f43f5e" strokeWidth="2" markerEnd="url(#arrMR)" />
        <rect x="20" y="492" width="152" height="76" rx="14" fill="rgba(16,185,129,0.06)" stroke="rgba(16,185,129,0.35)" />
        <text x="96" y="526" textAnchor="middle" fill="#6ee7b7" fontSize="16" fontWeight="600">Merchant</text>
        <text x="96" y="548" textAnchor="middle" fill="#a1a1aa" fontSize="12">Settled</text>
        <rect x="188" y="492" width="152" height="76" rx="14" fill="rgba(244,63,94,0.06)" stroke="rgba(244,63,94,0.35)" />
        <text x="264" y="526" textAnchor="middle" fill="#fda4af" fontSize="16" fontWeight="600">Attack</text>
        <text x="264" y="548" textAnchor="middle" fill="#a1a1aa" fontSize="12">Blocked · $0 lost</text>
      </svg>
      {/* desktop: horizontal flow */}
      <svg viewBox="0 0 920 300" className="hidden w-full sm:block" role="img" aria-label="Architecture: owner wallet funds the AgentPolicyVault, which enforces caps, allowlist and kill-switch before the agent session key can pay a merchant; blocked attacks revert with zero funds lost.">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#71717a" />
          </marker>
          <marker id="arrG" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#10b981" />
          </marker>
          <marker id="arrR" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="#f43f5e" />
          </marker>
        </defs>

        {/* Owner */}
        <rect x="10" y="105" width="170" height="90" rx="14" fill="#17171c" stroke="rgba(255,255,255,0.14)" />
        <text x="95" y="140" textAnchor="middle" fill="#fafafa" fontSize="16" fontWeight="600">Owner Wallet</text>
        <text x="95" y="163" textAnchor="middle" fill="#a1a1aa" fontSize="12">Sets policy · withdraws</text>
        <text x="95" y="181" textAnchor="middle" fill="#a1a1aa" fontSize="12">any time</text>

        {/* Vault */}
        <rect x="250" y="55" width="300" height="190" rx="16" fill="rgba(16,185,129,0.05)" stroke="rgba(16,185,129,0.4)" />
        <text x="400" y="88" textAnchor="middle" fill="#6ee7b7" fontSize="17" fontWeight="700">AgentPolicyVault</text>
        <text x="400" y="108" textAnchor="middle" fill="#a1a1aa" fontSize="12">Every payment is checked onchain</text>
        {['Per-transaction cap', 'Rolling 24h bucket', 'Merchant allowlist', 'Kill-switch + guardian'].map((rail, i) => (
          <g key={rail}>
            <rect x="278" y={122 + i * 30} width="244" height="22" rx="6" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.09)" />
            <text x="400" y={137 + i * 30} textAnchor="middle" fill="#e4e4e7" fontSize="12.5">{rail}</text>
          </g>
        ))}

        {/* Agent */}
        <rect x="620" y="105" width="150" height="90" rx="14" fill="#17171c" stroke="rgba(255,255,255,0.14)" />
        <text x="695" y="140" textAnchor="middle" fill="#fafafa" fontSize="16" fontWeight="600">Agent</text>
        <text x="695" y="163" textAnchor="middle" fill="#a1a1aa" fontSize="12">Session key</text>
        <text x="695" y="181" textAnchor="middle" fill="#a1a1aa" fontSize="12">EIP-712 intents</text>

        {/* Merchant */}
        <rect x="810" y="60" width="100" height="70" rx="14" fill="rgba(16,185,129,0.06)" stroke="rgba(16,185,129,0.35)" />
        <text x="860" y="90" textAnchor="middle" fill="#6ee7b7" fontSize="14" fontWeight="600">Merchant</text>
        <text x="860" y="110" textAnchor="middle" fill="#a1a1aa" fontSize="11">Settled</text>

        {/* Blocked */}
        <rect x="810" y="170" width="100" height="70" rx="14" fill="rgba(244,63,94,0.06)" stroke="rgba(244,63,94,0.35)" />
        <text x="860" y="200" textAnchor="middle" fill="#fda4af" fontSize="14" fontWeight="600">Attack</text>
        <text x="860" y="220" textAnchor="middle" fill="#a1a1aa" fontSize="11">Blocked · $0 lost</text>

        {/* arrows */}
        <line x1="184" y1="150" x2="244" y2="150" stroke="#71717a" strokeWidth="2" markerEnd="url(#arr)" />
        <line x1="554" y1="150" x2="614" y2="150" stroke="#71717a" strokeWidth="2" markerEnd="url(#arr)" />
        <path d="M770 130 C 790 115, 795 105, 806 98" fill="none" stroke="#10b981" strokeWidth="2" markerEnd="url(#arrG)" />
        <path d="M770 170 C 790 185, 795 195, 806 202" fill="none" stroke="#f43f5e" strokeWidth="2" markerEnd="url(#arrR)" />

        <text x="214" y="138" textAnchor="middle" fill="#71717a" fontSize="11">funds</text>
        <text x="584" y="138" textAnchor="middle" fill="#71717a" fontSize="11">pays via</text>
      </svg>
      <p className="mt-4 text-sm leading-relaxed text-zinc-400">
        The owner funds the vault and sets the rules once. From then on the contract — not the agent, not a server —
        decides whether each payment may settle. Limit increases and new merchants are timelocked for 24 hours, so a
        stolen session key cannot quietly widen its own permissions.
      </p>
    </div>
  );
}

function ContractCard({ name, address, blurb }: { name: string; address: string; blurb: string }) {
  return (
    <div className="card flex flex-col p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-mono text-[15px] font-semibold text-zinc-50">{name}</h3>
        <span className="badge badge-mint">
          <IconShieldCheck size={12} /> Verified
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">{blurb}</p>
      <div className="mt-auto pt-4">
        <div className="flex items-center gap-2">
          <code className="tnum min-w-0 flex-1 truncate rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-xs text-zinc-300 ring-1 ring-white/[0.08]" title={address}>
            {address}
          </code>
          <CopyButton text={address} label={`${name} address copied.`} />
        </div>
        <a
          href={addrUrl(address)}
          target="_blank"
          rel="noopener noreferrer"
          className="ext-link mt-4 inline-flex items-center gap-1 text-sm"
        >
          View verified source on Blockscout <IconExternal size={13} />
        </a>
      </div>
    </div>
  );
}

const AUDIT_STATS = [
  { value: 'GO', label: 'Independent review', sub: 'Final sign-off, zero code blockers' },
  { value: 'v1-abi-freeze', label: 'Frozen release', sub: 'Deployed bytecode matches the tag' },
  { value: '81/81', label: 'Tests pass', sub: 'Unit, fuzz & invariant suites' },
  { value: '100%', label: 'Coverage', sub: 'Lines, branches & functions' },
  { value: 'Clean', label: 'Slither', sub: 'Static analysis, findings triaged' },
  { value: 'Cancun', label: 'EVM target', sub: 'Opcode-verified live on Chain 46630' },
];

const RAILS = [
  {
    title: 'Per-transaction cap',
    copy: 'No single payment can exceed the limit you set — a $500 drain against a $25 cap reverts before any funds move.',
  },
  {
    title: 'Rolling 24h bucket',
    copy: 'A token bucket refills continuously, so spending is bounded in every rolling window — there is no fixed-window boundary to exploit.',
  },
  {
    title: 'Merchant allowlist',
    copy: 'Agents can only pay recipients you approved. Adding a merchant takes a 24h timelock; removing one is instant.',
  },
  {
    title: 'Kill-switch & guardian',
    copy: 'Freeze all agent spending in one transaction, or delegate freezing to a pause-only guardian. Withdrawals always work, even while frozen.',
  },
];

const ROADMAP = [
  {
    stage: 'M1',
    weeks: 'Weeks 1–4',
    title: 'Mainnet & audit',
    copy: 'Deploy the audited vault on Robinhood Chain Mainnet with native USDG, complete external security review, and publish an open-source TypeScript SDK for agent frameworks.',
  },
  {
    stage: 'M2',
    weeks: 'Weeks 5–8',
    title: 'x402 middleware & gasless UX',
    copy: 'Ship an x402-compatible HTTP 402 payment adapter on GuardRailPay EIP-712 intents, with sponsored gas so end users never think about fees.',
  },
  {
    stage: 'M3',
    weeks: 'Weeks 9–12',
    title: 'Adoption pilot',
    copy: 'Onboard pilot API and commerce merchants plus the first hundred funded vaults — recurring USDG bills and automated RWA dollar-cost averaging.',
  },
];

export default function Security() {
  return (
    <div className="mx-auto max-w-6xl px-5 pt-12 pb-4 sm:px-8 sm:pt-16">
      <SectionTitle
        eyebrow="Trust hub"
        title="Security, verified in public"
        sub="The contracts are source-verified, the test suite is exhaustive, and every claim on this page links to evidence you can check yourself."
      />

      <ArchitectureDiagram />

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <ContractCard
          name="AgentPolicyVault"
          address={VAULT}
          blurb="The firewall itself: per-agent caps, rolling 24h bucket, merchant allowlists, timelocked increases, EIP-712 signed intents and the kill-switch."
        />
        <ContractCard
          name="MockUSDG"
          address={MOCK_USDG}
          blurb="Test USDG for the testnet demo, with a free faucet. On mainnet the vault holds native USDG instead."
        />
      </div>

      <div className="mt-14">
        <SectionTitle title="Audit & test summary" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {AUDIT_STATS.map((s) => (
            <div key={s.label} className="card px-5 py-5">
              <p className="tnum truncate text-2xl font-bold tracking-tight text-zinc-50">{s.value}</p>
              <p className="mt-1 text-sm font-semibold text-zinc-200">{s.label}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">{s.sub}</p>
            </div>
          ))}
        </div>
        <a href={SECURITY_URL} target="_blank" rel="noopener noreferrer" className="btn btn-secondary mt-6">
          Read the full security model (SECURITY.md) <IconExternal size={14} />
        </a>
      </div>

      <div className="mt-14">
        <SectionTitle title="How the guardrails work" sub="Four independent checks run inside the contract on every payment. Any one of them can stop a payment on its own." />
        <div className="grid gap-3 sm:grid-cols-2">
          {RAILS.map((r) => (
            <div key={r.title} className="card px-6 py-6">
              <h3 className="text-[15px] font-semibold text-zinc-50">{r.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{r.copy}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-14">
        <SectionTitle title="Roadmap" />
        <p className="mb-5">
          <span className="badge badge-mint">
            <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Testnet Live — Chain 46630
          </span>
        </p>
        <div className="grid gap-3 lg:grid-cols-3">
          {ROADMAP.map((m) => (
            <div key={m.stage} className="card flex flex-col px-6 py-6">
              <p className="flex items-center gap-2">
                <span className="badge badge-slate">{m.stage}</span>
                <span className="text-xs font-medium text-zinc-400">{m.weeks}</span>
              </p>
              <h3 className="mt-3 text-[15px] font-semibold text-zinc-50">{m.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{m.copy}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
