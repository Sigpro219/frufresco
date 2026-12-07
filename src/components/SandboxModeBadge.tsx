'use client';

import { FlaskConical } from 'lucide-react';

/**
 * Permanent visual indicator rendered only when running against FruFrescoSandbox.
 * Uses fixed pointer-events-none positioning so header/sticky table offsets remain untouched.
 */
export default function SandboxModeBadge() {
  if (process.env.NEXT_PUBLIC_SANDBOX_MODE !== 'true') {
    return null;
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="no-print sf-sandbox-bar"
      />
      <div
        role="status"
        aria-label="Modo Sandbox con base de datos aislada"
        className="no-print sf-sandbox-badge"
      >
        <FlaskConical size={14} style={{ flexShrink: 0 }} />
        <span>SANDBOX • BD AISLADA</span>
      </div>
    </>
  );
}
