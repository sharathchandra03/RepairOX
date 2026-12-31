"use client";
/* Mark one employee's day by hand: present, half day, absent or leave, with optional in / out times and a note.
   For a CRM user this overrides what their login recorded for that day (and Clear puts the login record back);
   for a non-CRM employee it is the attendance. */
import { useEffect, useState } from "react";
import { CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";
import { TimePicker } from "@/components/ui/time-picker";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { StatusChip } from "@/components/employees/attendance-ui";
import { toast } from "@/components/ui/toaster";
import type { AttendanceData } from "@/lib/attendance-data";
import { isCrmTracked } from "@/lib/attendance-data";
import { STATUS_LABEL, hhmmToMin, localMinutes, minToHhmm, type AttStatus } from "@/lib/attendance";
import { localDateStartMs, localDateKey } from "@/lib/work-session";
import type { TeamMember } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

const CHOICES: AttStatus[] = ["present", "half_day", "absent", "leave"];
const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export function MarkAttendanceDialog({ open, onClose, member, date, att }: { open: boolean; onClose: () => void; member: TeamMember | null; date: string; att: AttendanceData }) {
  const [status, setStatus] = useState<AttStatus>("present");
  const [inT, setInT] = useState(""); const [outT, setOutT] = useState(""); const [note, setNote] = useState(""); const [saving, setSaving] = useState(false);
  const existing = member ? att.markOf(member.id, date) : undefined;
  const result = member ? att.daysOf(member).find((d) => d.date === date) : undefined;
  useEffect(() => {
    if (!open || !member) return;
    const m = att.markOf(member.id, date);
    setStatus(m?.status && CHOICES.includes(m.status) ? m.status : result && (result.kind === "half_day" || result.kind === "absent" || result.kind === "leave") ? result.kind : "present");
    const t = (iso: string | null | undefined) => (iso ? minToHhmm(localMinutes(new Date(iso).getTime(), att.tz)) : "");
    setInT(t(m?.inAt)); setOutT(t(m?.outAt)); setNote(m?.note ?? ""); setSaving(false);
  }, [open, member?.id, date]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!member) return null;
  const crm = isCrmTracked(member);
  const at = (hhmm: string) => (hhmm ? new Date(localDateStartMs(date, att.tz) + hhmmToMin(hhmm) * 60_000).toISOString() : null);
  const worked = status === "present" || status === "half_day";
  async function save() {
    if (worked && inT && outT && hhmmToMin(outT) <= hhmmToMin(inT)) { toast.error("The out time must be after the in time"); return; }
    setSaving(true);
    try { if (await att.mark({ staffId: member!.id, date, status, inAt: worked ? at(inT) : null, outAt: worked ? at(outT) : null, note: note.trim() })) { toast.success(`${member!.name}: ${STATUS_LABEL[status]}`, { description: longDate(date) }); onClose(); } } finally { setSaving(false); }
  }
  async function clear() { setSaving(true); try { if (await att.clear(member!.id, date)) { toast.success("Mark removed", { description: crm ? "The day goes back to the login record." : undefined }); onClose(); } } finally { setSaving(false); } }
  const future = date > localDateKey(Date.now(), att.tz);
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={CalendarCheck} width="max-w-md" title="Mark attendance" subtitle={`${member.name} · ${longDate(date)}`}
      footer={<div className="flex items-center justify-between gap-2"><div>{existing && <Button variant="outline" onClick={clear} disabled={saving} className="text-rose-600">Clear mark</Button>}</div><div className="flex gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} loading={saving} disabled={saving}>Save</Button></div></div>}>
      <div className="space-y-4">
        {result && <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-3.5 py-2.5"><span className="text-[12.5px] text-muted-foreground">{existing ? "Marked by hand" : crm ? "From their login" : "Now"}</span><StatusChip r={result} tz={att.tz} /></div>}
        <div>
          <Label>Status</Label>
          <div className="mt-1.5 grid grid-cols-2 gap-3">
            {CHOICES.map((s) => { const blocked = future && s !== "leave"; return (
              <button key={s} type="button" disabled={blocked} aria-pressed={status === s} onClick={() => setStatus(s)}
                className={cn("h-[38px] rounded-xl border text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40", status === s ? "border-[#4361EE] bg-[#EEF1FD] text-[#3347B8] ring-2 ring-[#4361EE]/15" : "border-input bg-card text-muted-foreground hover:border-[#4361EE]/40")}>{STATUS_LABEL[s]}</button>
            ); })}
          </div>
          {future && <p className="mt-1.5 text-[12px] text-muted-foreground">A day to come can only be planned as leave.</p>}
        </div>
        {worked && (
          <div className="grid grid-cols-2 gap-4">
            <div><Label>In time <span className="font-normal">(optional)</span></Label><div className="mt-1.5"><TimePicker value={inT} onChange={setInT} className="h-[38px]" placeholder="Not set" /></div></div>
            <div><Label>Out time <span className="font-normal">(optional)</span></Label><div className="mt-1.5"><TimePicker value={outT} onChange={setOutT} className="h-[38px]" placeholder="Not set" /></div></div>
          </div>
        )}
        <div>
          <Label className="text-amber-700">Notes</Label>
          <Textarea className="mt-1.5 min-h-[60px] border-amber-300 bg-amber-50/60 focus:border-amber-500" value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "leave" ? "e.g. Sick leave" : "Optional"} />
        </div>
        {crm && <p className="text-[12px] text-muted-foreground">This employee is clocked by their CRM login. A mark here overrides it for this day only.</p>}
      </div>
    </RoxCenteredForm>
  );
}

