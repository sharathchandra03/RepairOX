"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Access editor (Roles & Permissions → "Access").
   One screen, three plain questions:
     1. WHO      — a Role, or one Person (person = role + their own exceptions)
     2. WHERE    — which areas they can open (Shop, Leads, Field …)
     3. WHAT     — per area: which pages show in their menu, and for each part
                   a single choice: No access · View · Edit · Full control.
                   "Fine-tune" lists the individual switches for the rare case.
   Role edits save to role_permissions / roles.workspaces / feature_visibility
   (unchanged pipeline). Person edits save ONLY the differences from the role
   (staff_access_overrides, 0151) — enforced by the DB, the API and the app.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Crown, Lock, RotateCcw, Save, Search, Ban, CheckCircle2, UserRound, Users, Eye, Sparkles, Store, Truck, Package, Wallet, Settings2, Layers } from "lucide-react";
import { FORM_TONES, type FormTone } from "@/components/common/form-section-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { RSelect } from "@/components/ui/rselect";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { usePermissions, resolveGrantedKeys } from "@/lib/permissions-context";
import { PERMISSION_GROUPS, WORKSPACES, type PermissionKey, type WorkspaceId } from "@/lib/permissions";
import { PERMISSION_MODULES, allModuleKeys, type ModuleDef } from "@/lib/permission-levels";
import { ACCESS_AREAS, type AccessArea } from "@/lib/access-areas";
import { diffToOverrides, indexOverrides, OWNER_ROLE_IDS, type AccessOverride } from "@/lib/access-overrides";
import { SHORTCUT_KEYS, SCOPE_KEYS, isOffered, missingFor, cascade, setWithAliases, aliasGroup, shortcutsCovering, keysCoveredBy, modulesOfKey } from "@/lib/access-deps";

const KEY_LABEL: Record<string, string> = Object.fromEntries(PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p.label])));
const ALL_MODULE_KEYS: PermissionKey[] = Array.from(new Set(PERMISSION_MODULES.flatMap((m) => allModuleKeys(m))));
const SENSITIVE_RE = /delete|void|reset|destructive|impersonate|backdate|cost|salary|payroll|profit|margin|revenue|merge|reverse|override|above limit|deactivate|settle|reconcile|bank transfer|reopen/i;

/* ── Levels ─────────────────────────────────────────────────────────────── */
type Level = "none" | "view" | "edit" | "full";
const LEVELS: { id: Level; label: string; help: string }[] = [
  { id: "none", label: "No access", help: "Can't see it." },
  { id: "view", label: "View", help: "Can open and read. Can't change anything." },
  { id: "edit", label: "Edit", help: "Can create and change records." },
  { id: "full", label: "Full control", help: "Can also delete, approve, assign and configure." },
];
const tierFor = (m: ModuleDef, l: Exclude<Level, "none">) => ((l === "view" ? m.levels.view : l === "edit" ? m.levels.work : m.levels.manage) ?? []).filter(isOffered);
function keysUpTo(m: ModuleDef, l: Level): PermissionKey[] {
  if (l === "none") return [];
  const order: Exclude<Level, "none">[] = ["view", "edit", "full"];
  return order.slice(0, order.indexOf(l) + 1).flatMap((x) => tierFor(m, x));
}
const sensitiveKeys = (m: ModuleDef) => (m.levels.full ?? []).filter(isOffered);
const offeredKeys = (m: ModuleDef) => allModuleKeys(m).filter(isOffered);
const supported = (m: ModuleDef): Level[] => ["none", ...(["view", "edit", "full"] as const).filter((l) => tierFor(m, l).length > 0)];
/** One switch modules (e.g. Sales Agent, My Account) render as On / Off. */
const isSwitch = (m: ModuleDef) => supported(m).length === 2;

function levelOf(m: ModuleDef, g: Set<PermissionKey>): { level: Level; custom: boolean } {
  const levels = supported(m).filter((l) => l !== "none") as Exclude<Level, "none">[];
  let level: Level = "none";
  for (const l of levels) if (keysUpTo(m, l).every((k) => g.has(k))) level = l;
  const expected = new Set(keysUpTo(m, level));
  const custom = offeredKeys(m).some((k) => !sensitiveKeys(m).includes(k) && expected.has(k) !== g.has(k));
  return { level, custom };
}

/* ── Draft ──────────────────────────────────────────────────────────────── */
interface Draft { keys: Set<PermissionKey>; ws: WorkspaceId[]; hidden: Map<string, boolean> }
const cloneDraft = (d: Draft): Draft => ({ keys: new Set(d.keys), ws: [...d.ws], hidden: new Map(d.hidden) });
const sameDraft = (a: Draft, b: Draft) =>
  a.keys.size === b.keys.size && [...a.keys].every((k) => b.keys.has(k))
  && a.ws.length === b.ws.length && a.ws.every((w) => b.ws.includes(w))
  && [...new Set([...a.hidden.keys(), ...b.hidden.keys()])].every((k) => !!a.hidden.get(k) === !!b.hidden.get(k));

type Mode = "role" | "person";

/* Each area gets its own colour + icon (same section-card look as Add Item). */
const AREA_STYLE: Record<string, { tone: FormTone; icon: React.ComponentType<{ className?: string }> }> = {
  shop: { tone: "blue", icon: Store },
  leads: { tone: "violet", icon: Users },
  field: { tone: "emerald", icon: Truck },
  inventory: { tone: "teal", icon: Package },
  money: { tone: "amber", icon: Wallet },
  admin: { tone: "indigo", icon: Settings2 },
  other: { tone: "sky", icon: Layers },
};

export function AccessEditor({ initialRoleId, initialPersonId }: { initialRoleId?: string; initialPersonId?: string }) {
  const {
    allRoles, grants, saveGrants, updateRoleWorkspaces, team, getRoleById,
    featureVisibility, setFeatureVisibilityBulk, loadPersonAccess, savePersonAccess, enterPreview,
  } = usePermissions();
  const [mode, setMode] = useState<Mode>(initialPersonId ? "person" : "role");
  const [roleId, setRoleId] = useState(initialRoleId ?? allRoles[0]?.id ?? "");
  const [personId, setPersonId] = useState(initialPersonId ?? "");
  const [pending, setPending] = useState<null | (() => void)>(null);
  const [query, setQuery] = useState("");
  const [openArea, setOpenArea] = useState<Set<string>>(new Set(["shop"]));
  const [fine, setFine] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [personOvr, setPersonOvr] = useState<AccessOverride[] | null>(null);
  const [personLoadErr, setPersonLoadErr] = useState<string | null>(null);

  const person = mode === "person" ? team.find((m) => m.id === personId) ?? null : null;
  const subjectRoleId = mode === "person" ? person?.roleId ?? "" : roleId;
  const subjectRole = getRoleById(subjectRoleId);
  const roleHasAll = grants[subjectRoleId] === "all" || resolveGrantedKeys(grants, subjectRoleId).has("full_access");
  const isOwnerRole = OWNER_ROLE_IDS.has(subjectRoleId);
  const locked = subjectRoleId === "platform_owner" || (mode === "person" && isOwnerRole);

  /* The ROLE baseline (what the role gives). */
  const roleBase = useMemo<Draft>(() => {
    const keys = resolveGrantedKeys(grants, subjectRoleId);
    if (roleHasAll) ALL_MODULE_KEYS.forEach((k) => keys.add(k));
    const hidden = new Map<string, boolean>();
    const fv = featureVisibility[subjectRoleId] ?? {};
    for (const a of ACCESS_AREAS) for (const p of a.pages) hidden.set(p.id, fv[p.id] === "hidden");
    return { keys, ws: [...(subjectRole?.workspaces ?? [])], hidden };
  }, [grants, subjectRoleId, roleHasAll, featureVisibility, subjectRole?.workspaces]);

  /* Load a person's exceptions. */
  useEffect(() => {
    if (mode !== "person" || !personId) { setPersonOvr(null); return; }
    let alive = true;
    setPersonOvr(null); setPersonLoadErr(null);
    void loadPersonAccess(personId).then((r) => { if (!alive) return; if (r.ok) setPersonOvr(r.overrides); else { setPersonOvr([]); setPersonLoadErr(r.error ?? "Could not load."); } });
    return () => { alive = false; };
  }, [mode, personId, loadPersonAccess]);

  /* The saved state of the subject (role, or role + person exceptions). */
  const savedDraft = useMemo<Draft>(() => {
    if (mode === "role") return roleBase;
    const d = cloneDraft(roleBase);
    const pa = indexOverrides(personOvr ?? []);
    pa.deny.forEach((k) => d.keys.delete(k as PermissionKey));
    pa.grant.forEach((k) => d.keys.add(k as PermissionKey));
    d.ws = d.ws.filter((w) => !pa.areaDeny.has(w));
    pa.areaGrant.forEach((w) => { if (!d.ws.includes(w as WorkspaceId)) d.ws.push(w as WorkspaceId); });
    pa.pages.forEach((v, fid) => d.hidden.set(fid, v === "hidden"));
    return d;
  }, [mode, roleBase, personOvr]);

  const [draft, setDraft] = useState<Draft>(savedDraft);
  const dirty = !sameDraft(draft, savedDraft);
  // Re-seed when the subject changes or its saved state changes while clean.
  const subjectKey = `${mode}:${mode === "role" ? roleId : personId}:${personOvr ? "l" : "u"}`;
  useEffect(() => { setDraft(cloneDraft(savedDraft)); setError(null); }, [subjectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!dirty) setDraft(cloneDraft(savedDraft)); }, [savedDraft]); // eslint-disable-line react-hooks/exhaustive-deps

  const guard = (fn: () => void) => { if (dirty) setPending(() => fn); else fn(); };

  const [notice, setNotice] = useState<string | null>(null);
  function mutate(fn: (d: Draft) => void) {
    if (locked) return;
    const n = cloneDraft(draft);
    fn(n);
    // Anything whose prerequisite is now off is switched off too — no half-working options.
    const removed = cascade(n.keys).filter((k) => draft.keys.has(k) && !n.keys.has(k) && isOffered(k));
    setNotice(removed.length ? `Also turned off (they need something you switched off): ${[...new Set(removed.map((k) => KEY_LABEL[k] ?? k))].slice(0, 6).join(", ")}${removed.length > 6 ? `, +${removed.length - 6} more` : ""}.` : null);
    setDraft(n);
    setSaved(false);
  }
  const setLevel = (m: ModuleDef, l: Level) => mutate((d) => {
    offeredKeys(m).filter((k) => !sensitiveKeys(m).includes(k)).forEach((k) => setWithAliases(d.keys, k, false));
    keysUpTo(m, l).forEach((k) => setWithAliases(d.keys, k, true));
    if (l === "none") sensitiveKeys(m).forEach((k) => setWithAliases(d.keys, k, false));
  });
  const toggleKey = (k: PermissionKey) => mutate((d) => { setWithAliases(d.keys, k, !aliasGroup(k).some((a) => d.keys.has(a))); });
  /** Turn a shortcut off WITHOUT losing the other things it allowed: they become explicit switches, only `except` is lost. */
  const turnOffShortcut = (shortcut: PermissionKey, except: PermissionKey) => mutate((d) => {
    keysCoveredBy(shortcut).filter((x) => x !== except && !aliasGroup(except).includes(x)).forEach((x) => setWithAliases(d.keys, x, true));
    d.keys.delete(shortcut);
  });
  const toggleWs = (w: WorkspaceId) => mutate((d) => { d.ws = d.ws.includes(w) ? d.ws.filter((x) => x !== w) : [...d.ws, w]; });
  const togglePage = (fid: string) => mutate((d) => d.hidden.set(fid, !d.hidden.get(fid)));
  const setAreaPages = (a: AccessArea, show: boolean) => mutate((d) => a.pages.forEach((p) => d.hidden.set(p.id, !show)));

  async function save() {
    setSaving(true); setError(null);
    try {
      if (mode === "role") {
        const keys = new Set(draft.keys);
        // full_access ("everything, incl. future features") survives only while nothing was taken away.
        keys.delete("full_access");
        if (roleHasAll && isOwnerRole && ALL_MODULE_KEYS.every((k) => keys.has(k))) keys.add("full_access");
        const r = await saveGrants(roleId, [...keys]);
        if (!r.ok) { setError(r.error ?? "Could not save."); return; }
        if (!sameWs(draft.ws, roleBase.ws) && draft.ws.length) updateRoleWorkspaces(roleId, draft.ws);
        const pageUpdates: Record<string, "hidden" | "visible"> = {};
        draft.hidden.forEach((h, fid) => { if (h !== !!roleBase.hidden.get(fid)) pageUpdates[fid] = h ? "hidden" : "visible"; });
        if (Object.keys(pageUpdates).length) setFeatureVisibilityBulk(roleId, pageUpdates);
      } else if (person) {
        const overrides = diffToOverrides({
          roleKeys: roleBase.keys, roleHasAll, wantKeys: draft.keys, consideredKeys: ALL_MODULE_KEYS,
          roleWs: roleBase.ws, wantWs: draft.ws, allWs: WORKSPACES.map((w) => w.id),
          rolePageHidden: (fid) => !!roleBase.hidden.get(fid), wantPageHidden: draft.hidden,
        });
        const r = await savePersonAccess(person.id, overrides);
        if (!r.ok) { setError(r.error ?? "Could not save."); return; }
        setPersonOvr(overrides);
      }
      setSaved(true); setTimeout(() => setSaved(false), 2500);
    } finally { setSaving(false); }
  }
  async function resetPersonToRole() {
    if (!person) return;
    setSaving(true); setError(null);
    const r = await savePersonAccess(person.id, []);
    setSaving(false);
    if (!r.ok) { setError(r.error ?? "Could not reset."); return; }
    setPersonOvr([]);
  }

  /* Person-mode helpers: what differs from the role. */
  const diffKey = (k: PermissionKey) => mode === "person" && draft.keys.has(k) !== roleBase.keys.has(k);
  const moduleChanged = (m: ModuleDef) => mode === "person" && allModuleKeys(m).some(diffKey);
  void modulesOfKey;
  const pageChanged = (fid: string) => mode === "person" && !!draft.hidden.get(fid) !== !!roleBase.hidden.get(fid);
  const wsChanged = (w: WorkspaceId) => mode === "person" && draft.ws.includes(w) !== roleBase.ws.includes(w);
  const personExceptions = mode === "person" ? (personOvr?.length ?? 0) : 0;

  const q = query.trim().toLowerCase();
  const areas = useMemo(() => ACCESS_AREAS.map((a) => {
    if (!q) return { a, modules: a.modules, pages: a.pages };
    const modules = a.modules.filter((m) => `${m.label} ${m.blurb} ${offeredKeys(m).map((k) => KEY_LABEL[k] ?? k).join(" ")}`.toLowerCase().includes(q));
    const pages = a.pages.filter((p) => p.label.toLowerCase().includes(q));
    if (a.label.toLowerCase().includes(q)) return { a, modules: a.modules, pages: a.pages };
    return { a, modules, pages };
  }).filter((x) => x.modules.length || x.pages.length), [q]);

  const ready = mode === "role" ? !!subjectRole : !!person && personOvr !== null;

  return (
    <div className="space-y-4 pb-20">
      {/* ── 1. WHO ─────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 lg:flex-nowrap">
          <p className="shrink-0 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">1 · Who?</p>
          <div className="inline-flex shrink-0 rounded-full border border-border bg-muted/40 p-1">
            {([["role", "A role", Users], ["person", "One person", UserRound]] as const).map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => guard(() => setMode(id))}
                className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-[13px] font-semibold transition",
                  mode === id ? "bg-[#4361EE] text-white shadow" : "text-zinc-600 hover:text-zinc-900")}>
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <div className="w-72 shrink-0">
            {mode === "role" ? (
              <RSelect className="h-[38px] w-full" searchable value={roleId} onChange={(v) => guard(() => setRoleId(v))}
                options={allRoles.map((r) => ({ label: r.label, value: r.id }))} />
            ) : (
              <RSelect className="h-[38px] w-full" searchable value={personId} placeholder="Search a person…" onChange={(v) => guard(() => setPersonId(v))}
                options={[{ label: "Search a person…", value: "" }, ...team.map((m) => ({ label: `${m.name} · ${getRoleById(m.roleId)?.label ?? m.roleId}${m.branch ? ` · ${m.branch}` : ""}`, value: m.id }))]} />
            )}
          </div>
          {mode === "role" && subjectRole?.summary && (
            <p className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground" title={subjectRole.summary}>{subjectRole.summary}</p>
          )}
          {mode === "role" && subjectRole && (
            <Button variant="outline" size="sm" className="ml-auto shrink-0 gap-1.5 whitespace-nowrap rounded-full" onClick={() => enterPreview(roleId)}>
              <Eye className="h-3.5 w-3.5" /> See the app as this role
            </Button>
          )}
        </div>
        {mode === "person" && person && (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
            <Avatar name={person.name} size={32} />
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold">{person.name}</p>
              <p className="text-[12px] text-muted-foreground">Role: <span className="font-medium text-foreground">{subjectRole?.label ?? person.roleId}</span>{person.branch ? ` · ${person.branch}` : ""}</p>
            </div>
            <span className={cn("ml-auto rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-inset",
              personExceptions ? "bg-orange-50 text-orange-700 ring-orange-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
              {personExceptions ? `${personExceptions} change${personExceptions === 1 ? "" : "s"} from the role` : "Same as the role"}
            </span>
            {personExceptions > 0 && !locked && (
              <Button variant="outline" size="sm" className="gap-1.5 rounded-full" disabled={saving} onClick={() => void resetPersonToRole()}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset to role
              </Button>
            )}
          </div>
        )}
        {mode === "person" && <p className="mt-2 text-[12px] text-muted-foreground">A person always gets their role&apos;s access. Change anything below to give or take away access for <b>this person only</b>. Changes are marked in orange.</p>}
        {personLoadErr && <p className="mt-2 text-[12px] text-rose-600">{personLoadErr}</p>}
      </div>

      {!ready && mode === "person" && (
        <div className="rounded-2xl border-2 border-dashed border-zinc-300 bg-card px-5 py-10 text-center text-[13px] text-muted-foreground">
          {personId ? "Loading…" : "Pick a person to see and change their access."}
        </div>
      )}

      {ready && (
        <>
          {locked && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] font-medium text-amber-800">
              <Lock className="h-4 w-4" /> {mode === "person" ? "Owners always have full access and can't be limited." : "Platform Owner always has full access and can't be edited."}
            </div>
          )}
          {!locked && roleHasAll && mode === "role" && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] font-medium text-amber-800">
              <Crown className="h-4 w-4" /> {subjectRole?.label} has full access to everything, including features added later.
            </div>
          )}

          {/* ── 2. WHERE ───────────────────────────────────────────────── */}
          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <p className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">2 · Which parts of RepairOX can they open?</p>
            <p className="mb-3 text-[12px] text-muted-foreground">Turned off = the part is not in their menu at all.</p>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {WORKSPACES.map((w) => {
                const on = draft.ws.includes(w.id);
                return (
                  <button key={w.id} type="button" disabled={locked} onClick={() => { if (on && draft.ws.length === 1) return; toggleWs(w.id); }}
                    className={cn("flex items-start gap-3 rounded-xl border-2 px-3.5 py-3 text-left transition",
                      on ? "border-[#4361EE]/50 bg-[#F5F7FF]" : "border-border bg-card hover:border-zinc-300",
                      wsChanged(w.id) && "ring-2 ring-orange-300", locked && "opacity-70")}>
                    <Toggle on={on} />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold">{w.label}</span>
                      <span className="block text-[11.5px] text-muted-foreground">{w.tagline}</span>
                      {wsChanged(w.id) && <ChangedTag />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── 3. WHAT ────────────────────────────────────────────────── */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">3 · What can they see and do?</p>
                <p className="text-[12px] text-muted-foreground">Open an area. Choose the pages they see, then pick one level for each part.</p>
              </div>
              <Input iconLeft={<Search className="h-4 w-4" />} placeholder="Find a page or permission (e.g. refund, kanban)" value={query} onChange={(e) => setQuery(e.target.value)} className="h-10 w-80" />
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-xl bg-[#F5F7FF] px-4 py-2.5 text-[12px] text-zinc-600">
              {LEVELS.map((l) => <span key={l.id}><b className="text-[#3A4DBB]">{l.label}</b> — {l.help}</span>)}
            </div>

            {areas.map(({ a, modules, pages }) => {
              const expanded = openArea.has(a.id) || !!q;
              const areaOff = !!a.workspace && !draft.ws.includes(a.workspace);
              const shown = a.pages.filter((p) => !draft.hidden.get(p.id)).length;
              const summary = a.modules.map((m) => levelOf(m, draft.keys).level);
              const best = summary.includes("full") ? "Full control" : summary.includes("edit") ? "Edit" : summary.includes("view") ? "View" : "No access";
              const changed = mode === "person" && (a.modules.some(moduleChanged) || a.pages.some((p) => pageChanged(p.id)));
              return (
                <div key={a.id} className={cn("overflow-hidden rounded-2xl border-2 bg-card shadow-[0_1px_2px_rgba(20,30,80,0.05),0_12px_28px_-18px_rgba(20,30,80,0.3)]", FORM_TONES[(AREA_STYLE[a.id] ?? AREA_STYLE.other).tone].box, areaOff && "opacity-60")}>
                  <button type="button" onClick={() => setOpenArea((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })}
                    className={cn("flex w-full items-center gap-3 bg-gradient-to-r px-4 py-3 text-left", FORM_TONES[(AREA_STYLE[a.id] ?? AREA_STYLE.other).tone].head, expanded && "border-b")}>
                    {(() => { const st = AREA_STYLE[a.id] ?? AREA_STYLE.other; const Icon = st.icon; return (
                      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-sm", FORM_TONES[st.tone].chip)}><Icon className="h-4 w-4" /></span>
                    ); })()}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-display text-[15px] font-bold tracking-tight">{a.label}</p>
                        <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 ring-1 ring-inset ring-black/5">{areaOff ? "Turned off above" : `Up to ${best}`}</span>
                        {a.pages.length > 0 && <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-600 ring-1 ring-inset ring-black/5">{shown} of {a.pages.length} pages shown</span>}
                        {changed && <ChangedTag />}
                      </div>
                      <p className="text-[12px] text-muted-foreground">{a.blurb}</p>
                    </div>
                    <ChevronDown className={cn("h-4 w-4 shrink-0 text-zinc-400 transition-transform", expanded && "rotate-180")} />
                  </button>
                  {expanded && (
                    <div className="space-y-4 px-4 py-4">
                      {pages.length > 0 && (
                        <div>
                          <div className="mb-2 flex items-center justify-between">
                            <div>
                              <p className="text-[12.5px] font-semibold">Which pages can they see?</p>
                              <p className="text-[11.5px] text-muted-foreground">
                                <span className="font-semibold text-[#3347B8]">✓ Blue = shown</span> in their menu.{" "}
                                <span className="font-semibold text-zinc-500">– Grey = hidden</span>, they won&apos;t see it at all. Click a page to switch.
                              </p>
                            </div>
                            {!locked && (
                              <span className="flex gap-3 text-[12px]">
                                <button type="button" className="font-medium text-[#4361EE] hover:underline" onClick={() => setAreaPages(a, true)}>Show all pages</button>
                                <button type="button" className="font-medium text-zinc-500 hover:underline" onClick={() => setAreaPages(a, false)}>Hide all pages</button>
                              </span>
                            )}
                          </div>
                          {/* Equal-width pills in a bounded, scrollable box (about 2 rows visible). */}
                          <div className="rox-grid-scroll max-h-[92px] overflow-y-auto rounded-xl border border-border bg-muted/20 p-2">
                            <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))]">
                              {pages.map((p) => {
                                const on = !draft.hidden.get(p.id);
                                return (
                                  <button key={p.id} type="button" disabled={locked} onClick={() => togglePage(p.id)} title={on ? `${p.label} is shown in their menu. Click to hide it.` : `${p.label} is hidden from them. Click to show it.`}
                                    className={cn("flex h-8 w-full min-w-0 items-center gap-2 rounded-full border px-3 text-[12.5px] font-medium transition",
                                      on ? "border-[#4361EE]/40 bg-[#EEF1FD] text-[#3347B8] hover:bg-[#E2E8FD]" : "border-zinc-200 bg-white text-zinc-400 hover:border-zinc-300",
                                      pageChanged(p.id) && "ring-2 ring-orange-300")}>
                                    <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white", on ? "bg-[#4361EE]" : "bg-zinc-300")}>{on ? "✓" : "–"}</span>
                                    <span className={cn("truncate", !on && "line-through")}>{p.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          <p className="mt-1.5 text-[11.5px] text-muted-foreground">Tip: a shown page also needs at least <b>View</b> on its part below, or it stays locked.</p>
                        </div>
                      )}
                      {modules.length > 0 && (
                        <div className="divide-y divide-border rounded-xl border border-border">
                          {modules.map((m) => (
                            <ModuleRow key={m.id} m={m} keys={draft.keys} locked={locked}
                              changed={moduleChanged(m)} diffKey={diffKey} onTurnOffShortcut={turnOffShortcut}
                              fineOpen={fine.has(m.id) || (!!q && !m.label.toLowerCase().includes(q))}
                              onFine={() => setFine((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}
                              onLevel={(l) => setLevel(m, l)} onToggle={toggleKey} query={q} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {areas.length === 0 && (
              <div className="rounded-xl border-2 border-dashed border-zinc-300 bg-card px-5 py-10 text-center text-[13px] text-muted-foreground">Nothing matches &ldquo;{query}&rdquo;.</div>
            )}
          </div>
        </>
      )}

      {notice && ready && (
        <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-[12.5px] font-medium text-sky-800">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0" /> <span className="flex-1">{notice}</span>
          <button type="button" className="text-sky-700 hover:underline" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}
      {/* ── Sticky save bar ─────────────────────────────────────────────── */}
      {ready && !locked && (dirty || saved || error) && (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-white/95 px-4 py-3 shadow-[0_12px_40px_-12px_rgba(20,30,80,0.3)] backdrop-blur">
          {error ? (
            <span className="flex items-center gap-2 text-[12.5px] font-medium text-rose-700"><Ban className="h-4 w-4" /> {error}</span>
          ) : saved && !dirty ? (
            <span className="flex items-center gap-2 text-[12.5px] font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" />
              Saved. {mode === "role" ? `Applies to everyone with the ${subjectRole?.label} role.` : `Applies to ${person?.name} only.`}</span>
          ) : (
            <span className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-700"><Sparkles className="h-4 w-4 text-[#4361EE]" />
              Unsaved changes {mode === "role" ? `for everyone with ${subjectRole?.label}` : `for ${person?.name} only`}.</span>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="md" className="gap-1.5 rounded-full" disabled={!dirty || saving} onClick={() => { setDraft(cloneDraft(savedDraft)); setError(null); }}>
              <RotateCcw className="h-4 w-4" /> Undo changes
            </Button>
            <Button size="md" className="gap-1.5 rounded-full" disabled={!dirty || saving} loading={saving} onClick={() => void save()}>
              <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        title="Discard unsaved changes?"
        description="You have changes that aren't saved yet. Switching will discard them."
        confirmLabel="Discard & switch"
        onConfirm={() => { const fn = pending; setPending(null); setDraft(cloneDraft(savedDraft)); fn?.(); }}
      />
    </div>
  );
}

function sameWs(a: string[], b: string[]) { return a.length === b.length && a.every((x) => b.includes(x)); }

function ChangedTag() {
  return <span className="inline-flex rounded-full bg-orange-50 px-2 py-0.5 text-[10.5px] font-semibold text-orange-700 ring-1 ring-inset ring-orange-200">Changed for this person</span>;
}

function Toggle({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn("relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full transition", on ? "bg-[#4361EE]" : "bg-zinc-300")}>
      <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", on ? "left-[18px]" : "left-0.5")} />
    </span>
  );
}

function ModuleRow({ m, keys, locked, changed, diffKey, fineOpen, onFine, onLevel, onToggle, onTurnOffShortcut, query }: {
  m: ModuleDef; keys: Set<PermissionKey>; locked: boolean; changed: boolean; diffKey: (k: PermissionKey) => boolean;
  fineOpen: boolean; onFine: () => void; onLevel: (l: Level) => void; onToggle: (k: PermissionKey) => void;
  onTurnOffShortcut: (shortcut: PermissionKey, except: PermissionKey) => void; query: string;
}) {
  const { level, custom } = levelOf(m, keys);
  const opts = supported(m);
  const sw = isSwitch(m);
  const sens = new Set(sensitiveKeys(m));
  const all = offeredKeys(m);
  const bucket = (pred: (k: PermissionKey) => boolean) => all.filter((k) => !sens.has(k) && pred(k));
  const tierOf = (k: PermissionKey): "view" | "edit" | "full" => (tierFor(m, "view").includes(k) ? "view" : tierFor(m, "edit").includes(k) ? "edit" : "full");
  const plain = (k: PermissionKey) => !SHORTCUT_KEYS.has(k) && !SCOPE_KEYS.has(k);
  const groups: { title: string; note?: string; keys: PermissionKey[]; tone?: string }[] = [
    { title: "View", keys: bucket((k) => plain(k) && tierOf(k) === "view") },
    { title: "Edit", keys: bucket((k) => plain(k) && tierOf(k) === "edit") },
    { title: "Delete, approve & configure", keys: bucket((k) => plain(k) && tierOf(k) === "full") },
    { title: "Whose records they can see", note: "Without these a person only sees their own / assigned records.", keys: bucket((k) => SCOPE_KEYS.has(k)) },
    { title: "Shortcuts", note: "One switch that allows many actions at once. While a shortcut is ON it overrides the single switches above — turn it off to control them one by one.", keys: bucket((k) => SHORTCUT_KEYS.has(k)), tone: "text-violet-700" },
    { title: "Sensitive extras (not part of any level, tick one by one)", keys: all.filter((k) => sens.has(k)), tone: "text-amber-700" },
  ].map((g) => ({ ...g, keys: query ? g.keys.filter((k) => (KEY_LABEL[k] ?? k).toLowerCase().includes(query) || m.label.toLowerCase().includes(query)) : g.keys }))
    .filter((g) => g.keys.length > 0);
  const extras = [...sens].filter((k) => keys.has(k)).length;
  const gateOff = all.some((k) => keys.has(k) && missingFor(k, keys).length > 0);
  return (
    <div className="px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13.5px] font-semibold">{m.label}</p>
            {custom && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200" title="Some single permissions differ from the level. Open Fine-tune to see them.">Fine-tuned</span>}
            {extras > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">+{extras} sensitive</span>}
            {gateOff && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200" title="Some options are on but something they need is off, so they won't work. Open Fine-tune.">Needs attention</span>}
            {changed && <ChangedTag />}
          </div>
          <p className="text-[12px] text-muted-foreground">{m.blurb}</p>
        </div>
        {sw ? (
          <button type="button" disabled={locked} onClick={() => onLevel(level === "none" ? opts[1] : "none")} className="flex items-center gap-2 text-[12.5px] font-semibold">
            <Toggle on={level !== "none"} /> {level !== "none" ? "On" : "Off"}
          </button>
        ) : (
          <div className="inline-flex rounded-full border border-border bg-muted/40 p-0.5">
            {LEVELS.map((l) => {
              const ok = opts.includes(l.id);
              const active = level === l.id;
              return (
                <button key={l.id} type="button" disabled={!ok || locked} onClick={() => onLevel(l.id)} title={ok ? l.help : "Not available for this part"}
                  className={cn("rounded-full px-3 py-1 text-[12px] font-semibold transition",
                    active ? (l.id === "none" ? "bg-zinc-600 text-white" : "bg-[#4361EE] text-white shadow") : ok ? "text-zinc-600 hover:bg-white" : "cursor-not-allowed text-zinc-300")}>
                  {l.label}
                </button>
              );
            })}
          </div>
        )}
        <button type="button" onClick={onFine} className="flex items-center gap-1 text-[12px] font-medium text-[#4361EE] hover:underline">
          Fine-tune <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", fineOpen && "rotate-180")} />
        </button>
      </div>
      {fineOpen && (
        <div className="mt-3 space-y-3 rounded-xl bg-muted/30 p-3">
          <p className="text-[11.5px] text-muted-foreground">Greyed options need something else switched on first (shown under the option). Switching a needed option off also switches off what depends on it.</p>
          {groups.map((g) => (
            <div key={g.title}>
              <p className={cn("text-[11.5px] font-semibold uppercase tracking-wide text-[#3A4DBB]", g.tone)}>{g.title}</p>
              {g.note && <p className="mb-1 text-[11px] text-muted-foreground">{g.note}</p>}
              <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
                {g.keys.map((k) => {
                  const label = KEY_LABEL[k] ?? k;
                  const checked = aliasGroup(k).some((a) => keys.has(a));
                  const miss = missingFor(k, keys);
                  const blocked = miss.length > 0;
                  const covering = !checked ? shortcutsCovering(k).filter((u) => keys.has(u)) : [];
                  const others = modulesOfKey(k).filter((x) => x.id !== m.id);
                  const covers = SHORTCUT_KEYS.has(k) ? keysCoveredBy(k).length : 0;
                  return (
                    <li key={k} className={cn("flex flex-col justify-center rounded-lg px-2 py-1.5", blocked && !checked ? "opacity-55" : "hover:bg-white", diffKey(k) && "bg-orange-50")}>
                      <div className="flex items-center gap-2">
                        <label className={cn("flex min-w-0 flex-1 items-center gap-2.5 text-[12.5px]", !locked && !(blocked && !checked) && "cursor-pointer", blocked && !checked && "cursor-not-allowed")}>
                          <Checkbox checked={checked} disabled={locked || (blocked && !checked)} aria-label={label} onChange={() => onToggle(k)} />
                          <span className="truncate" title={label}>{label}</span>
                        </label>
                        {SENSITIVE_RE.test(label) && <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">Sensitive</span>}
                        {covers > 0 && <span className="shrink-0 text-[10px] font-medium text-violet-700">covers {covers}</span>}
                        {others.length > 0 && <span className="shrink-0 text-[10px] text-muted-foreground" title={`The same switch also appears under ${others.map((o) => o.label).join(", ")}.`}>also in {others[0].label}</span>}
                        {diffKey(k) && <span className="shrink-0 text-[10px] font-semibold text-orange-700">{checked ? "Added" : "Removed"}</span>}
                      </div>
                      {blocked && (
                        <p className={cn("ml-[26px] text-[10.5px]", checked ? "font-semibold text-rose-600" : "text-muted-foreground")}>
                          {checked ? "On, but won't work: needs " : "Needs "}{miss.map((x) => KEY_LABEL[x] ?? x).join(" + ")}
                        </p>
                      )}
                      {!blocked && covering.length > 0 && (
                        <p className="ml-[26px] text-[10.5px] text-violet-700">
                          Still allowed through the “{KEY_LABEL[covering[0]] ?? covering[0]}” shortcut.{" "}
                          {!locked && <button type="button" className="font-semibold underline" onClick={() => onTurnOffShortcut(covering[0], k)}>Turn the shortcut off (keep everything else)</button>}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
