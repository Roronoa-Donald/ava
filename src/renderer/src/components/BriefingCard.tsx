import { CalendarDays, CheckSquare, FolderGit2 } from "lucide-react";
import type { Briefing, BriefingEvent } from "@shared/types";

const time = (e: BriefingEvent) =>
  e.allDay ? "All day" : new Date(e.start).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function Events({ title, list }: { title: string; list: BriefingEvent[] }) {
  return (
    <div>
      <p className="text-[11px] tracking-wider text-mute uppercase">{title}</p>
      {list.length ? (
        <ul className="mt-1 space-y-0.5">
          {list.map((e, i) => (
            <li key={i} className="flex gap-3 text-[13px]">
              <span className="w-14 shrink-0 font-mono text-[12px] text-holo">{time(e)}</span>
              <span className="text-ink">
                {e.title}
                {e.location && <span className="text-mute"> · {e.location}</span>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[13px] text-mute">Nothing scheduled.</p>
      )}
    </div>
  );
}

export default function BriefingCard({ briefing }: { briefing: Briefing }) {
  const open = briefing.projects.filter((p) => p.changed > 0);
  const day = new Date(briefing.generatedAt).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  return (
    <div className="rise selectable space-y-3.5 rounded-xl border border-holo/25 bg-holo/[0.04] p-4">
      <p className="font-display text-[15px] font-semibold text-ink">Briefing · {day}</p>

      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-[12px] font-semibold text-holo">
          <CalendarDays size={14} /> Calendar
        </h3>
        <Events title="Today" list={briefing.today} />
        <Events title="Tomorrow" list={briefing.tomorrow} />
        {briefing.calendarNote && <p className="text-[12px] text-warn">{briefing.calendarNote}</p>}
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-[12px] font-semibold text-holo">
          <CheckSquare size={14} /> Open tasks ({briefing.tasks.length})
        </h3>
        {briefing.tasks.length ? (
          <ul className="mt-1 space-y-0.5 text-[13px] text-ink">
            {briefing.tasks.slice(0, 12).map((t, i) => (
              <li key={i}>
                · {t.text}
                {t.due && <span className="font-mono text-[11.5px] text-warn"> due {t.due}</span>}
              </li>
            ))}
            {briefing.tasks.length > 12 && <li className="text-mute">…and {briefing.tasks.length - 12} more</li>}
          </ul>
        ) : (
          <p className="mt-1 text-[13px] text-mute">No open tasks.</p>
        )}
        {briefing.tasksNote && <p className="mt-1 text-[12px] text-warn">{briefing.tasksNote}</p>}
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-[12px] font-semibold text-holo">
          <FolderGit2 size={14} /> Projects with open work ({open.length} of {briefing.projects.length})
        </h3>
        {open.length ? (
          <ul className="mt-1 space-y-1 text-[13px]">
            {open.map((p) => (
              <li key={p.path}>
                <span className="text-ink">{p.name}</span>
                <span className="font-mono text-[11.5px] text-mute">
                  {" "}
                  {p.branch} · {p.changed} changed{p.lastCommitAge ? ` · last commit ${p.lastCommitAge}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[13px] text-mute">Everything is committed.</p>
        )}
      </section>
    </div>
  );
}
