"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Phase 2 — WhatsApp / Email / SMS campaign builder.
 * Left: the form. Right: a live phone-style preview with WhatsApp / Email / SMS
 * tabs. Nothing is sent until a human presses Send and confirms. WhatsApp uses
 * an approved Meta template (synced copy); the sender name shown is the real
 * Meta verified name, or the number when Meta has not approved a name yet.
 */

type Channel = "WHATSAPP" | "EMAIL" | "SMS";

const CAMPAIGN_TYPES: { value: string; label: string }[] = [
  { value: "TEST_SERIES", label: "Test series" },
  { value: "EVENT", label: "Event" },
  { value: "CLASS_SCHEDULE", label: "Class schedule" },
  { value: "OFFER", label: "Offer" },
  { value: "NOTICE", label: "Notice" },
];

interface TemplateDTO {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  qualityScore: string | null;
  headerFormat: string | null;
  bodyText: string | null;
  footerText: string | null;
  variableCount: number;
  buttonsJson: any;
}

interface ConnectionDTO {
  configured: boolean;
  provider: string;
  senderName: string | null;
  displayPhone: string | null;
  qualityRating: string | null;
  dailyLimit: number | null;
  tokenSource: string | null;
  phoneIdSource: string | null;
  note: string | null;
}

interface RateDTO {
  marketingRatePaise: number;
  utilityRatePaise: number;
  gstPercent: number;
}

interface AudienceCounts {
  valid: number;
  duplicate: number;
  optedOut: number;
  invalid: number;
  noPermission: number;
  permissionTracked: boolean;
  totalDeliverable: number;
  isEveryone: boolean;
  sample: { name: string; phone: string }[];
}

interface Props {
  batches: { id: string; name: string }[];
  classes: string[];
  canManage: boolean;
  currentUserName: string | null;
  currentUserPhone: string | null;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fillVars(text: string, map: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (_m, k: string) => (map[k] != null && map[k] !== "" ? map[k] : `{{${k}}}`));
}

export function CampaignBuilder({ batches, classes, canManage, currentUserName, currentUserPhone }: Props) {
  // ---- form state ----
  const [name, setName] = useState("");
  const [campaignType, setCampaignType] = useState<string>("TEST_SERIES");
  const [channels, setChannels] = useState<Channel[]>(["WHATSAPP"]);
  const [messageText, setMessageText] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({});
  const [mediaUrl, setMediaUrl] = useState("");
  const [buttonText, setButtonText] = useState("");
  const [buttonUrl, setButtonUrl] = useState("");

  // audience
  const [batchId, setBatchId] = useState("");
  const [studentClass, setStudentClass] = useState("");
  const [tags, setTags] = useState("");
  const [pastedNumbers, setPastedNumbers] = useState("");

  // loaded data
  const [templates, setTemplates] = useState<TemplateDTO[]>([]);
  const [connection, setConnection] = useState<ConnectionDTO | null>(null);
  const [rate, setRate] = useState<RateDTO | null>(null);
  const [counts, setCounts] = useState<AudienceCounts | null>(null);

  // ui
  const [previewTab, setPreviewTab] = useState<Channel>("WHATSAPP");
  const [loadingAudience, setLoadingAudience] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [testNumber, setTestNumber] = useState(currentUserPhone || "");
  const [showConfirm, setShowConfirm] = useState(false);
  const [everyoneTyped, setEveryoneTyped] = useState("");

  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.name === templateName) || null,
    [templates, templateName]
  );
  const approvedTemplates = useMemo(() => templates.filter((t) => t.status === "APPROVED"), [templates]);

  // ---- load templates + connection ----
  const loadTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/team/whatsapp/templates", { credentials: "include" });
      const json = await res.json();
      if (json?.success) setTemplates(json.data.templates || []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadTemplates();
    (async () => {
      try {
        const res = await fetch("/api/team/whatsapp/connection-info", { credentials: "include" });
        const json = await res.json();
        if (json?.success) {
          setConnection(json.data.connection);
          setRate(json.data.rate);
        }
      } catch {
        /* ignore */
      }
    })();
  }, [loadTemplates]);

  // ---- audience counts (debounced) ----
  const refreshAudience = useCallback(async () => {
    setLoadingAudience(true);
    try {
      const res = await fetch("/api/team/whatsapp/campaigns/audience", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          batchId: batchId || null,
          studentClass: studentClass || null,
          tags: tags ? tags.split(",").map((t) => t.trim()).filter(Boolean) : null,
          pastedNumbers: pastedNumbers || null,
        }),
      });
      const json = await res.json();
      if (json?.success) setCounts(json.data.counts);
      else setMsg({ kind: "err", text: json?.error || "Audience check failed" });
    } catch {
      setMsg({ kind: "err", text: "Audience check failed" });
    } finally {
      setLoadingAudience(false);
    }
  }, [batchId, studentClass, tags, pastedNumbers]);

  useEffect(() => {
    const t = setTimeout(refreshAudience, 500);
    return () => clearTimeout(t);
  }, [refreshAudience]);

  // ---- helpers ----
  const toggleChannel = (c: Channel) => {
    setChannels((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const insertToken = (token: string) => {
    const el = messageRef.current;
    if (!el) {
      setMessageText((m) => m + token);
      return;
    }
    const start = el.selectionStart ?? messageText.length;
    const end = el.selectionEnd ?? messageText.length;
    const next = messageText.slice(0, start) + token + messageText.slice(end);
    setMessageText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + token.length;
    });
  };

  const onPickTemplate = (tn: string) => {
    setTemplateName(tn);
    const t = templates.find((x) => x.name === tn);
    setTemplateVars({});
    if (t?.bodyText && !messageText.trim()) setMessageText(t.bodyText);
  };

  const onSync = async () => {
    setSyncing(true);
    setMsg(null);
    try {
      const res = await fetch("/api/team/whatsapp/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "sync" }),
      });
      const json = await res.json();
      if (json?.success) {
        setMsg({ kind: "ok", text: `Synced ${json.data.synced} template(s) from Meta.` });
        await loadTemplates();
      } else {
        setMsg({ kind: "err", text: json?.error || "Sync failed" });
      }
    } catch {
      setMsg({ kind: "err", text: "Sync failed" });
    } finally {
      setSyncing(false);
    }
  };

  const onUpload = async (file: File) => {
    if (file.size > MAX_IMAGE_BYTES) {
      setMsg({ kind: "err", text: "Image is over 5 MB (Meta's limit). Please use a smaller JPEG or PNG." });
      return;
    }
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setMsg({ kind: "err", text: "Meta allows only JPEG or PNG images in the header." });
      return;
    }
    setUploading(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "whatsapp");
      const res = await fetch("/api/upload", { method: "POST", credentials: "include", body: fd });
      const json = await res.json();
      if (json?.success && json.data?.url) {
        const url: string = json.data.url.startsWith("http")
          ? json.data.url
          : `${window.location.origin}${json.data.url}`;
        setMediaUrl(url);
        setMsg({ kind: "ok", text: "Image uploaded." });
      } else {
        setMsg({ kind: "err", text: json?.error || "Upload failed" });
      }
    } catch {
      setMsg({ kind: "err", text: "Upload failed" });
    } finally {
      setUploading(false);
    }
  };

  // ---- preview values ----
  const previewName = counts?.sample?.[0]?.name || "Rahul";
  const previewBatch = batches.find((b) => b.id === batchId)?.name || "Your Batch";
  const previewMap: Record<string, string> = {
    name: previewName,
    batch: previewBatch,
    date: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
    time: "6:00 PM",
    "1": templateVars["1"] || previewName,
    "2": templateVars["2"] || previewBatch,
    "3": templateVars["3"] || "",
  };
  // Merge any filled template vars by number.
  Object.entries(templateVars).forEach(([k, v]) => {
    if (v) previewMap[k] = v;
  });

  const bodySource = selectedTemplate?.bodyText || messageText || "Your message preview will appear here.";
  const previewBody = fillVars(bodySource, previewMap);
  const senderLabel = connection?.senderName || connection?.displayPhone || "Your Business";

  // ---- cost ----
  const category: "MARKETING" | "UTILITY" = (selectedTemplate?.category === "UTILITY" ? "UTILITY" : "MARKETING");
  const ratePaise = rate ? (category === "UTILITY" ? rate.utilityRatePaise : rate.marketingRatePaise) : 0;
  const deliverable = counts?.totalDeliverable || 0;
  const basePaise = deliverable * ratePaise;
  const gstPct = rate?.gstPercent ?? 18;
  const gstPaise = Math.round((basePaise * gstPct) / 100);
  const totalPaise = basePaise + gstPaise;

  // ---- validation ----
  const needsTemplate = channels.includes("WHATSAPP");
  const canSend =
    canManage &&
    name.trim().length > 0 &&
    channels.length > 0 &&
    deliverable > 0 &&
    (!needsTemplate || (selectedTemplate && selectedTemplate.status === "APPROVED"));

  const buildPayload = () => ({
    name: name.trim(),
    campaignType,
    channels,
    templateName: selectedTemplate?.name || "",
    templateLanguage: selectedTemplate?.language || "en",
    templateParams: templateVars,
    messageText: messageText.trim() || null,
    mediaUrl: mediaUrl || null,
    buttonText: buttonText.trim() || null,
    buttonUrl: buttonUrl.trim() || null,
    targetBatchId: batchId || null,
    targetClass: studentClass || null,
    targetTags: tags ? tags.split(",").map((t) => t.trim()).filter(Boolean) : [],
    pastedNumbers: pastedNumbers || null,
  });

  const saveDraft = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/team/whatsapp/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(buildPayload()),
      });
      const json = await res.json();
      if (json?.success) setMsg({ kind: "ok", text: "Draft saved." });
      else setMsg({ kind: "err", text: json?.error || "Could not save draft" });
    } catch {
      setMsg({ kind: "err", text: "Could not save draft" });
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    if (!testNumber.trim()) {
      setMsg({ kind: "err", text: "Enter a test number (yours) first." });
      return;
    }
    if (needsTemplate && (!selectedTemplate || selectedTemplate.status !== "APPROVED")) {
      setMsg({ kind: "err", text: "Pick an approved template before sending a WhatsApp test." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/team/whatsapp/send-direct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          phone: testNumber.trim(),
          templateName: selectedTemplate?.name || undefined,
          templateLang: selectedTemplate?.language || undefined,
          templateParams: Object.keys(templateVars).length ? templateVars : undefined,
          bodyText: previewBody,
          mediaUrl: mediaUrl || undefined,
          headerFormat: mediaUrl ? "IMAGE" : undefined,
          dispatchNow: true,
        }),
      });
      const json = await res.json();
      if (json?.success && json.data?.accepted) setMsg({ kind: "ok", text: "Test sent — check that number." });
      else setMsg({ kind: "err", text: json?.error || json?.data?.error || "Test send failed" });
    } catch {
      setMsg({ kind: "err", text: "Test send failed" });
    } finally {
      setBusy(false);
    }
  };

  const confirmAndSend = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const createRes = await fetch("/api/team/whatsapp/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(buildPayload()),
      });
      const createJson = await createRes.json();
      if (!createJson?.success) {
        setMsg({ kind: "err", text: createJson?.error || "Could not create campaign" });
        setBusy(false);
        return;
      }
      const campaignId = createJson.data.campaign.id;
      const sendRes = await fetch(`/api/team/whatsapp/campaigns/${campaignId}/send`, {
        method: "POST",
        credentials: "include",
      });
      const sendJson = await sendRes.json();
      if (sendJson?.success) {
        setMsg({ kind: "ok", text: `Campaign started — ${sendJson.data.queuedRecipients} recipient(s) queued.` });
        setShowConfirm(false);
      } else {
        setMsg({ kind: "err", text: sendJson?.error || "Send failed" });
      }
    } catch {
      setMsg({ kind: "err", text: "Send failed" });
    } finally {
      setBusy(false);
    }
  };

  // ======================================================================
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* ------------------------- LEFT: FORM ------------------------- */}
      <div className="space-y-5">
        {msg && (
          <div
            className={`rounded-lg px-4 py-3 text-sm ${
              msg.kind === "ok"
                ? "bg-green-50 text-green-800 border border-green-200"
                : msg.kind === "err"
                  ? "bg-red-50 text-red-800 border border-red-200"
                  : "bg-blue-50 text-blue-800 border border-blue-200"
            }`}
          >
            {msg.text}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Campaign name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. NEET Test Series launch"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>

        {/* type */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Type</label>
          <div className="flex flex-wrap gap-2">
            {CAMPAIGN_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setCampaignType(t.value)}
                className={`px-3 py-1.5 rounded-full text-sm border ${
                  campaignType === t.value
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-gray-700 border-gray-300"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* channels */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Channels</label>
          <div className="flex gap-2">
            {(["WHATSAPP", "EMAIL", "SMS"] as Channel[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => toggleChannel(c)}
                className={`px-3 py-1.5 rounded-lg text-sm border ${
                  channels.includes(c)
                    ? "bg-emerald-50 text-emerald-700 border-emerald-400"
                    : "bg-white text-gray-500 border-gray-300"
                }`}
              >
                {c === "WHATSAPP" ? "WhatsApp" : c === "EMAIL" ? "Email" : "SMS"}
              </button>
            ))}
          </div>
        </div>

        {/* template (WhatsApp) */}
        {channels.includes("WHATSAPP") && (
          <div className="rounded-lg border border-gray-200 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-gray-700">Approved WhatsApp template</label>
              <button
                type="button"
                onClick={onSync}
                disabled={syncing}
                className="text-xs px-2 py-1 rounded border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                {syncing ? "Syncing…" : "Sync from Meta"}
              </button>
            </div>
            <select
              value={templateName}
              onChange={(e) => onPickTemplate(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="">— Select an approved template —</option>
              {approvedTemplates.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name} ({t.category})
                </option>
              ))}
            </select>
            {templates.length === 0 && (
              <p className="text-xs text-gray-500">
                No templates synced yet. Press “Sync from Meta”. (In MOCK / unconnected mode this stays empty — we never
                invent templates.)
              </p>
            )}
            {templates.length > 0 && approvedTemplates.length === 0 && (
              <p className="text-xs text-amber-600">No APPROVED templates yet. Only approved templates can be sent.</p>
            )}
            {selectedTemplate && selectedTemplate.variableCount > 0 && (
              <div className="space-y-1 pt-1">
                <p className="text-xs text-gray-600">Fill template variables:</p>
                {Array.from({ length: selectedTemplate.variableCount }).map((_, i) => {
                  const key = String(i + 1);
                  return (
                    <input
                      key={key}
                      value={templateVars[key] || ""}
                      onChange={(e) => setTemplateVars((p) => ({ ...p, [key]: e.target.value }))}
                      placeholder={`Variable {{${key}}}`}
                      className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* message text */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm font-medium text-gray-700">Message</label>
            <span className="text-xs text-gray-400">{messageText.length} chars</span>
          </div>
          <div className="flex flex-wrap gap-1 mb-1">
            {[
              { t: "{{name}}", l: "Name" },
              { t: "{{batch}}", l: "Batch" },
              { t: "{{date}}", l: "Date" },
              { t: "{{time}}", l: "Time" },
            ].map((b) => (
              <button
                key={b.t}
                type="button"
                onClick={() => insertToken(b.t)}
                className="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600 hover:bg-gray-200"
              >
                + {b.l}
              </button>
            ))}
          </div>
          <textarea
            ref={messageRef}
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            rows={4}
            placeholder="Write your message. Use the buttons above to insert the student's name, batch, date or time."
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {channels.includes("WHATSAPP") && selectedTemplate && (
            <p className="text-xs text-gray-400 mt-1">
              For WhatsApp the approved template wording is what sends; this text is used for Email/SMS and the preview.
            </p>
          )}
        </div>

        {/* image */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Image (optional)</label>
          <div className="flex items-center gap-2">
            <input
              type="file"
              accept="image/jpeg,image/png"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUpload(f);
              }}
              className="text-sm"
            />
            {uploading && <span className="text-xs text-gray-500">Uploading…</span>}
          </div>
          <input
            value={mediaUrl}
            onChange={(e) => setMediaUrl(e.target.value)}
            placeholder="…or paste an image URL"
            className="w-full mt-2 rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <p className="text-xs text-gray-400 mt-1">JPEG or PNG, up to 5 MB (Meta's limit).</p>
        </div>

        {/* button */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Button text</label>
            <input
              value={buttonText}
              onChange={(e) => setButtonText(e.target.value)}
              placeholder="Register now"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Button link</label>
            <input
              value={buttonUrl}
              onChange={(e) => setButtonUrl(e.target.value)}
              placeholder="https://…"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* audience */}
        <div className="rounded-lg border border-gray-200 p-3 space-y-2">
          <label className="text-sm font-medium text-gray-700">Audience</label>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              className="rounded-lg border border-gray-300 px-2 py-2 text-sm"
            >
              <option value="">All batches</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              value={studentClass}
              onChange={(e) => setStudentClass(e.target.value)}
              className="rounded-lg border border-gray-300 px-2 py-2 text-sm"
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  Class {c}
                </option>
              ))}
            </select>
          </div>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="Tags (comma separated)"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <textarea
            value={pastedNumbers}
            onChange={(e) => setPastedNumbers(e.target.value)}
            rows={2}
            placeholder="Paste phone numbers (one per line or comma separated)"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />

          {/* counts */}
          <div className="flex flex-wrap gap-2 text-xs pt-1">
            {loadingAudience ? (
              <span className="text-gray-400">Counting…</span>
            ) : counts ? (
              <>
                <Badge color="green">{counts.valid} valid</Badge>
                <Badge color="gray">{counts.duplicate} duplicate</Badge>
                <Badge color="amber">{counts.optedOut} opted-out</Badge>
                {counts.invalid > 0 && <Badge color="red">{counts.invalid} invalid</Badge>}
                <Badge color="gray">
                  {counts.permissionTracked ? `${counts.noPermission} no-permission` : "no-permission: — (Phase 3)"}
                </Badge>
              </>
            ) : (
              <span className="text-gray-400">—</span>
            )}
          </div>
          {counts?.isEveryone && (
            <p className="text-xs text-amber-600">
              ⚠ No filter selected — this targets <strong>every active contact</strong>.
            </p>
          )}
        </div>
      </div>

      {/* ------------------------- RIGHT: PREVIEW ------------------------- */}
      <div className="space-y-4">
        {/* connection line */}
        <div className="text-xs text-gray-500">
          {connection?.configured ? (
            <span>
              Sender: <strong>{senderLabel}</strong>
              {connection.qualityRating ? ` · quality ${connection.qualityRating}` : ""}
              {connection.dailyLimit != null ? ` · daily limit ${connection.dailyLimit.toLocaleString("en-IN")}` : ""}
            </span>
          ) : (
            <span className="text-amber-600">{connection?.note || "Checking connection…"}</span>
          )}
        </div>

        {/* preview tabs */}
        <div className="flex gap-1">
          {(["WHATSAPP", "EMAIL", "SMS"] as Channel[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setPreviewTab(c)}
              className={`px-3 py-1 text-xs rounded-t-lg border-b-2 ${
                previewTab === c ? "border-emerald-500 text-emerald-700 font-medium" : "border-transparent text-gray-400"
              }`}
            >
              {c === "WHATSAPP" ? "WhatsApp" : c === "EMAIL" ? "Email" : "SMS"}
            </button>
          ))}
        </div>

        {/* phone frame */}
        <div className="mx-auto w-full max-w-sm rounded-[2rem] border-8 border-gray-800 bg-[#e5ddd5] p-3 min-h-[460px] shadow-lg">
          {previewTab === "WHATSAPP" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 bg-[#075e54] text-white rounded-t-lg px-3 py-2 -mx-3 -mt-3 mb-2">
                <div className="h-8 w-8 rounded-full bg-white/30 flex items-center justify-center text-xs">AP</div>
                <div className="text-sm font-medium truncate">{senderLabel}</div>
              </div>
              <div className="bg-white rounded-lg p-2 shadow-sm max-w-[85%]">
                {mediaUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaUrl} alt="header" className="rounded mb-2 w-full object-cover max-h-48" />
                )}
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{previewBody}</p>
                {selectedTemplate?.footerText && (
                  <p className="text-[11px] text-gray-400 mt-1">{selectedTemplate.footerText}</p>
                )}
                <div className="text-[10px] text-gray-400 text-right mt-1">
                  {new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                </div>
                {buttonText && (
                  <div className="border-t mt-2 pt-1 text-center text-[#00a5f4] text-sm font-medium">🔗 {buttonText}</div>
                )}
              </div>
            </div>
          )}

          {previewTab === "EMAIL" && (
            <div className="bg-white rounded-lg p-3 text-sm">
              <div className="border-b pb-2 mb-2">
                <div className="text-gray-500 text-xs">From: {senderLabel}</div>
                <div className="font-semibold">{name || "Campaign subject"}</div>
              </div>
              {mediaUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaUrl} alt="header" className="rounded mb-2 w-full object-cover max-h-48" />
              )}
              <p className="text-gray-800 whitespace-pre-wrap">{previewBody}</p>
              {buttonText && (
                <div className="mt-3">
                  <span className="inline-block bg-emerald-600 text-white px-4 py-2 rounded text-sm">{buttonText}</span>
                </div>
              )}
              <p className="text-[10px] text-gray-400 mt-3">Unsubscribe link is added automatically.</p>
            </div>
          )}

          {previewTab === "SMS" && (
            <div className="bg-white rounded-lg p-3 text-sm max-w-[85%]">
              <p className="text-gray-800 whitespace-pre-wrap">
                {previewBody}
                {buttonUrl ? `\n${buttonUrl}` : ""}
              </p>
            </div>
          )}
        </div>

        {!connection?.configured && previewTab === "WHATSAPP" && (
          <p className="text-[11px] text-gray-400 text-center">
            Meta has not approved a sender name here, so students see the number — that's what the preview shows.
          </p>
        )}
      </div>

      {/* ------------------------- BOTTOM BAR ------------------------- */}
      <div className="lg:col-span-2 sticky bottom-0 bg-white border-t pt-3 mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={saveDraft}
          disabled={busy || !canManage || !name.trim()}
          className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          Save draft
        </button>
        <div className="flex items-center gap-1">
          <input
            value={testNumber}
            onChange={(e) => setTestNumber(e.target.value)}
            placeholder="Test number"
            className="w-36 rounded-lg border border-gray-300 px-2 py-2 text-sm"
          />
          <button
            type="button"
            onClick={sendTest}
            disabled={busy || !canManage}
            className="px-3 py-2 rounded-lg border border-emerald-400 text-emerald-700 text-sm hover:bg-emerald-50 disabled:opacity-50"
          >
            Send test
          </button>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => {
            setEveryoneTyped("");
            setShowConfirm(true);
          }}
          disabled={!canSend || busy}
          className="px-6 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
        >
          Send
        </button>
      </div>

      {/* ------------------------- CONFIRM MODAL ------------------------- */}
      {showConfirm && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-lg font-semibold">Confirm send</h3>
            <div className="text-sm text-gray-700 space-y-1">
              <Row k="People" v={`${deliverable.toLocaleString("en-IN")}`} />
              <Row k="Type" v={CAMPAIGN_TYPES.find((t) => t.value === campaignType)?.label || campaignType} />
              <Row k="Channels" v={channels.join(", ")} />
              <Row
                k={`Est. cost (${category.toLowerCase()} @ ${rupees(ratePaise)}/msg)`}
                v={rupees(basePaise)}
              />
              <Row k={`GST (${gstPct}%)`} v={rupees(gstPaise)} />
              <Row k="Total" v={rupees(totalPaise)} bold />
              <Row
                k="Meta daily limit left"
                v={connection?.dailyLimit != null ? connection.dailyLimit.toLocaleString("en-IN") : "unknown"}
              />
            </div>

            {counts?.isEveryone && (
              <div className="bg-amber-50 border border-amber-200 rounded p-2 text-sm">
                This targets everyone ({deliverable}). Type the number{" "}
                <strong>{deliverable}</strong> to confirm:
                <input
                  value={everyoneTyped}
                  onChange={(e) => setEveryoneTyped(e.target.value)}
                  className="w-full mt-1 rounded border border-gray-300 px-2 py-1 text-sm"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="px-4 py-2 rounded-lg border border-gray-300 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmAndSend}
                disabled={busy || (counts?.isEveryone ? everyoneTyped.trim() !== String(deliverable) : false)}
                className="px-5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium disabled:opacity-50"
              >
                {busy ? "Sending…" : "Confirm & send"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Badge({ children, color }: { children: React.ReactNode; color: "green" | "gray" | "amber" | "red" }) {
  const map: Record<string, string> = {
    green: "bg-green-100 text-green-700",
    gray: "bg-gray-100 text-gray-600",
    amber: "bg-amber-100 text-amber-700",
    red: "bg-red-100 text-red-700",
  };
  return <span className={`px-2 py-0.5 rounded-full ${map[color]}`}>{children}</span>;
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-gray-500">{k}</span>
      <span className={bold ? "font-semibold" : ""}>{v}</span>
    </div>
  );
}
