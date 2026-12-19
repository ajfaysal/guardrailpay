/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional WalletConnect (Reown) project ID — free at cloud.reown.com. Enables the 300+ wallet QR flow. */
  readonly VITE_WC_PROJECT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
