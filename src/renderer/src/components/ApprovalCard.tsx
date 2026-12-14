import { ShieldCheck } from "lucide-react";
import type { ApprovalRequest } from "@shared/types";

/** Ava wants to change something: nothing happens until the user presses Approve. */
export default function ApprovalCard({
  request,
  answer,
  onAnswer,
}: {
  request: ApprovalRequest;
  answer?: boolean;
  onAnswer: (id: string, ok: boolean) => void;
}) {
  const pending = answer === undefined;
  return (
    <div className={`rise rounded-xl border p-3.5 ${pending ? "border-warn/40 bg-warn/[0.06]" : "border-line bg-white/[0.03] opacity-70"}`}>
      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
        <ShieldCheck size={15} className="text-warn" />
        {request.title}
      </div>
      {request.reason && <p className="mt-1 text-[12.5px] text-mute">{request.reason}</p>}
      <pre className="selectable scroll-thin mt-2 max-h-44 overflow-auto rounded-lg bg-black/40 p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-all text-ink/90">
        {request.detail.join("\n")}
      </pre>
      {pending ? (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => onAnswer(request.id, true)}
            className="rounded-lg bg-warn px-3.5 py-1.5 text-[13px] font-semibold text-void hover:brightness-110"
          >
            Approve
          </button>
          <button
            type="button"
            onClick={() => onAnswer(request.id, false)}
            className="rounded-lg bg-white/8 px-3.5 py-1.5 text-[13px] text-ink hover:bg-white/12"
          >
            Decline
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-mute">{answer ? "Approved" : "Declined"}</p>
      )}
    </div>
  );
}
