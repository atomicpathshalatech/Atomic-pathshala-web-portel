"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** "Has my payment arrived?" for an order the bank has not confirmed yet. */
export function PaymentCheckButton({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "waiting" | "error">("idle");

  async function check() {
    setState("busy");
    const res = await fetch(`/api/batches/${batchId}/payment-status`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) return setState("error");
    setState(body?.data?.paymentPending ? "waiting" : "idle");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-label-sm">
      <button
        type="button"
        onClick={check}
        disabled={state === "busy"}
        className="font-bold text-primary hover:underline disabled:opacity-60"
      >
        {state === "busy" ? "Checking…" : "Check payment now"}
      </button>
      {state === "waiting" && <span className="text-on-surface-variant">The bank has not confirmed it yet. Please don&apos;t pay again.</span>}
      {state === "error" && <span className="text-error">Could not check right now. Please try again in a minute.</span>}
    </div>
  );
}
