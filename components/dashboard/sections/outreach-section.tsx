"use client";

import * as React from "react";
import {
  Mail,
  Send,
  FileText,
  Paperclip,
  Shield,
  Trash2,
  Info,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ExternalLink,
  Pause,
  Play,
  XCircle,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  useLeadsQuery,
  useUpdateLeadMutation,
  useSettingsQuery,
  useCreateCampaignMutation,
  useCampaignSummaryQuery,
  useGmailStatusQuery,
  useDisconnectGmailMutation,
} from "@/lib/hooks/use-export-leads";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { calculateSpamRisk } from "@/lib/email-helpers";
import { toast } from "sonner";

export function OutreachSection() {
  const { data: leadsData } = useLeadsQuery({ limit: 10000 });
  const updateLeadMutation = useUpdateLeadMutation();
  const { data: settings } = useSettingsQuery();
  const { data: campaignSummary, refetch: refetchCampaignSummary } = useCampaignSummaryQuery();
  const { data: gmailStatus, refetch: refetchGmailStatus } = useGmailStatusQuery();
  const disconnectGmailMutation = useDisconnectGmailMutation();
  const createCampaignMutation = useCreateCampaignMutation();

  const leads = leadsData?.leads || [];
  const products = leadsData?.products || [];
  const [selectedProduct, setSelectedProduct] = React.useState<string>("all");
  const [recipientTab, setRecipientTab] = React.useState<"qualified" | "excluded">("qualified");

  // Composer state
  const [subject, setSubject] = React.useState(
    "Artisanal Singing Bowls & Handcrafted Sound Sets for {{company_name}} [Direct Exporter]"
  );

  const [body, setBody] = React.useState(
    `Dear {{contact_name}},\n\nI came across {{company_name}} while reviewing top-tier home decor and wellness showrooms in {{state}}, {{country}}.\n\nWe are direct manufacturers and exporters of authentic hand-hammered 7-metal Tibetan Singing Bowls, meditation bells, and bronze acoustic decor based in Moradabad & Jaipur, India.\n\nKey highlights for US wholesalers:\n• 100% hand-tuned frequencies (Chakra sets from 4" to 14")\n• Direct FOB / CIF pricing (saving 35-45% compared to US domestic distributors)\n• Custom laser engraving and retail gift packaging available\n• Low MOQ for trial orders with door-to-door DHL/Air Cargo delivery\n\nI have attached our 2026 Wholesale Product Presentation & Pricing Catalog (PDF) for your review.\n\nCould we arrange a brief 5-minute call or reply with your preferred bowl sizes for complimentary sample dispatch?\n\nWarm regards,\n\nAvinash Singh\nHead of International Trade\nAura Crafts Exports, India\nWhatsApp / Direct: +91 98110 23456\nWeb: https://auracraftsexports.com`
  );

  const [attachment, setAttachment] = React.useState<{
    id?: string;
    name: string;
    size: string;
    sizeMB?: number;
  } | null>(null);

  const [isUploading, setIsUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Safeguards state
  const [safeguards, setSafeguards] = React.useState({
    dailyCap: 40,
    delayMin: 60,
    delayMax: 120,
    warmUpMode: true,
    skipAlreadyContacted: true,
    autoStopBounce: true,
  });

  // Listen for Gmail OAuth popup messages
  React.useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data?.type === "GMAIL_OAUTH_SUCCESS") {
        refetchGmailStatus();
        toast.success(`Gmail account connected: ${e.data.email || "Authorized"}`);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [refetchGmailStatus]);

  const productFilteredLeads = React.useMemo(() => {
    if (selectedProduct === "all") return leads;
    const target = selectedProduct.toLowerCase().trim();
    return leads.filter((l) => (l.product || "Singing Bowls").toLowerCase() === target);
  }, [leads, selectedProduct]);

  // Eligible recipients
  const eligibleRecipients = React.useMemo(() => {
    return productFilteredLeads.filter((l) => {
      if (!l.email || !l.email.trim()) return false;
      if (l.emailValid !== true) return false;
      if (l.aiClass !== "b2b") return false;
      if (safeguards.skipAlreadyContacted && l.emailStatus !== "not_sent") return false;
      return true;
    });
  }, [productFilteredLeads, safeguards.skipAlreadyContacted]);

  // Valid-email leads that are currently excluded from default B2B outreach
  const excludedValidEmailLeads = React.useMemo(() => {
    return productFilteredLeads.filter((l) => {
      if (!l.email || !l.email.trim()) return false;
      if (l.emailValid !== true) return false;
      const isB2B = l.aiClass === "b2b";
      const isNotSent = !safeguards.skipAlreadyContacted || l.emailStatus === "not_sent";
      return !(isB2B && isNotSent);
    });
  }, [productFilteredLeads, safeguards.skipAlreadyContacted]);

  const sampleLead = eligibleRecipients[0] || productFilteredLeads.find((l) => l.emailValid === true) || leads[0];

  const previewSubject = React.useMemo(() => {
    if (!sampleLead) return subject;
    return subject
      .replace(/{{company_name}}/g, sampleLead.company)
      .replace(/(?:Dear|Hi|Hello)\s+{{contact_name}},?/gi, sampleLead.contactName ? `Dear ${sampleLead.contactName},` : "Hello,")
      .replace(/{{contact_name}}/g, sampleLead.contactName || "Hello,")
      .replace(/{{product}}/g, sampleLead.product || "Singing Bowls")
      .replace(/{{country}}/g, sampleLead.country)
      .replace(/{{state}}/g, sampleLead.state || "US");
  }, [subject, sampleLead]);

  const previewBody = React.useMemo(() => {
    if (!sampleLead) return body;
    return body
      .replace(/{{company_name}}/g, sampleLead.company)
      .replace(/(?:Dear|Hi|Hello)\s+{{contact_name}},?/gi, sampleLead.contactName ? `Dear ${sampleLead.contactName},` : "Hello,")
      .replace(/{{contact_name}}/g, sampleLead.contactName || "Hello,")
      .replace(/{{product}}/g, sampleLead.product || "Singing Bowls")
      .replace(/{{country}}/g, sampleLead.country)
      .replace(/{{state}}/g, sampleLead.state || "US");
  }, [body, sampleLead]);

  // Spam-risk evaluation
  const spamEval = React.useMemo(() => {
    return calculateSpamRisk({
      subject,
      body,
      hasAttachment: !!attachment,
      attachmentSizeMB: attachment?.sizeMB || 2.4,
      hasUnsubscribe: true,
    });
  }, [subject, body, attachment]);

  const [confirmDialogOpen, setConfirmDialogOpen] = React.useState(false);
  const [isSending, setIsSending] = React.useState(false);
  const [isTesting, setIsTesting] = React.useState(false);

  const insertToken = (token: string) => {
    setBody((prev) => `${prev} ${token}`);
  };

  const handleConnectGmail = () => {
    window.open("/api/auth/gmail", "gmail-oauth", "width=520,height=640");
  };

  const handleDisconnectGmail = async () => {
    try {
      await disconnectGmailMutation.mutateAsync();
      toast.success("Gmail disconnected successfully.");
    } catch (err: any) {
      toast.error(err.message || "Failed to disconnect Gmail");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Only PDF files are supported for catalog attachments.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error("Catalog PDF exceeds the 10MB limit.");
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/campaigns/attachment", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");

      setAttachment({
        id: data.attachmentId,
        name: data.filename,
        size: `${data.sizeMB} MB`,
        sizeMB: data.sizeMB,
      });

      toast.success(`Attached ${data.filename} (${data.sizeMB} MB)`);
    } catch (err: any) {
      toast.error(err.message || "Failed to upload PDF attachment");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleRemoveAttachment = async () => {
    if (attachment?.id) {
      try {
        await fetch(`/api/campaigns/attachment?attachmentId=${attachment.id}`, {
          method: "DELETE",
        });
      } catch {}
    }
    setAttachment(null);
    toast.info("Attachment removed from outreach draft.");
  };

  const [activeCampaignId, setActiveCampaignId] = React.useState<string | null>(null);
  const [campaignProgress, setCampaignProgress] = React.useState<any | null>(null);

  React.useEffect(() => {
    if (!activeCampaignId) return;
    let isMounted = true;

    const fetchProgress = async () => {
      try {
        const res = await fetch(`/api/campaigns/${activeCampaignId}/progress`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setCampaignProgress(data.progress);
            if (data.progress.status === "completed" || data.progress.status === "cancelled") {
              refetchCampaignSummary();
            }
          }
        }
      } catch {}
    };

    fetchProgress();
    const interval = setInterval(fetchProgress, 2500);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [activeCampaignId, refetchCampaignSummary]);

  const handlePauseCampaign = async () => {
    if (!activeCampaignId) return;
    try {
      await fetch(`/api/campaigns/${activeCampaignId}/pause`, { method: "POST" });
      toast.info("Campaign paused.");
      const res = await fetch(`/api/campaigns/${activeCampaignId}/progress`);
      if (res.ok) {
        const data = await res.json();
        setCampaignProgress(data.progress);
      }
    } catch {}
  };

  const handleResumeCampaign = async () => {
    if (!activeCampaignId) return;
    try {
      await fetch(`/api/campaigns/${activeCampaignId}/resume`, { method: "POST" });
      toast.success("Campaign resumed.");
      const res = await fetch(`/api/campaigns/${activeCampaignId}/progress`);
      if (res.ok) {
        const data = await res.json();
        setCampaignProgress(data.progress);
      }
    } catch {}
  };

  const handleCancelCampaign = async () => {
    if (!activeCampaignId) return;
    try {
      await fetch(`/api/campaigns/${activeCampaignId}/cancel`, { method: "POST" });
      toast.warning("Campaign cancelled.");
      const res = await fetch(`/api/campaigns/${activeCampaignId}/progress`);
      if (res.ok) {
        const data = await res.json();
        setCampaignProgress(data.progress);
      }
    } catch {}
  };

  const handleStartCampaign = async () => {
    setConfirmDialogOpen(false);
    setIsSending(true);

    try {
      const targetProduct =
        selectedProduct !== "all"
          ? selectedProduct
          : eligibleRecipients[0]?.product || "Singing Bowls";
      const res = await createCampaignMutation.mutateAsync({
        name: `${targetProduct} Outreach - ${new Date().toLocaleDateString()}`,
        product: targetProduct,
        country: "United States",
        subject,
        bodyTemplate: body,
        attachmentId: attachment?.id,
        leadIds: selectedProduct !== "all" ? eligibleRecipients.map((l) => l.id) : undefined,
        sendConfig: safeguards,
      });

      setIsSending(false);
      refetchCampaignSummary();
      if (res.campaignId || res.campaign?.id) {
        setActiveCampaignId(res.campaignId || res.campaign?.id);
      }
      toast.success("Outreach Campaign Queued!", {
        description: res.message,
      });
    } catch (err: any) {
      setIsSending(false);
      toast.error(err.message || "Failed to start campaign");
    }
  };

  const handleSendTestEmail = async () => {
    setIsTesting(true);
    try {
      const recipient = settings?.senderEmail || gmailStatus?.email || "";
      if (!recipient) {
        toast.error("Please configure your Sender Email in Settings before sending a test email.");
        setIsTesting(false);
        return;
      }
      const res = await fetch("/api/campaigns/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientEmail: recipient,
          subject,
          bodyTemplate: body,
          attachmentId: attachment?.id,
          attachmentName: attachment?.name,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed test send");
      toast.success("Test Email Dispatched!", {
        description: `Sent to ${recipient} with ${attachment ? attachment.name : "no attachment"}.`,
      });
    } catch (err: any) {
      toast.error(err.message || "Test send failed");
    } finally {
      setIsTesting(false);
    }
  };

  const sentToday = campaignSummary?.sentToday ?? 0;
  const effectiveDailyCap = campaignSummary?.dailyCap ?? safeguards.dailyCap ?? 40;
  const remainingBudget = Math.max(0, effectiveDailyCap - sentToday);
  const queueCount = Math.min(eligibleRecipients.length, remainingBudget, safeguards.dailyCap);

  return (
    <div className="space-y-6 animate-fade-in-slide">
      {/* Live Campaign Runner Progress Card */}
      {campaignProgress && (
        <Card className="p-4 border-accent/40 bg-accent/5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-sm text-foreground">Campaign Queue Progress</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                  campaignProgress.status === "completed"
                    ? "bg-emerald-500/20 text-emerald-400"
                    : campaignProgress.status === "paused"
                    ? "bg-amber-500/20 text-amber-400"
                    : campaignProgress.status === "cancelled"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-accent/20 text-accent"
                }`}
              >
                {campaignProgress.status}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {campaignProgress.status === "running" && (
                <Button size="sm" variant="outline" onClick={handlePauseCampaign} className="h-7 text-xs gap-1">
                  <Pause className="w-3 h-3" /> Pause
                </Button>
              )}
              {campaignProgress.status === "paused" && (
                <Button size="sm" variant="outline" onClick={handleResumeCampaign} className="h-7 text-xs gap-1">
                  <Play className="w-3 h-3" /> Resume
                </Button>
              )}
              {(campaignProgress.status === "running" ||
                campaignProgress.status === "paused" ||
                campaignProgress.status === "queued") && (
                <Button size="sm" variant="destructive" onClick={handleCancelCampaign} className="h-7 text-xs gap-1">
                  <XCircle className="w-3 h-3" /> Cancel
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>
                Dispatched {campaignProgress.sentCount} of {campaignProgress.totalPlanned} planned
                {campaignProgress.bouncedCount > 0 && ` (${campaignProgress.bouncedCount} bounced)`}
              </span>
              <span className="font-mono font-bold text-accent">
                {campaignProgress.totalPlanned > 0
                  ? Math.round((campaignProgress.sentCount / campaignProgress.totalPlanned) * 100)
                  : 0}%
              </span>
            </div>
            <div className="w-full bg-secondary rounded-full h-2 overflow-hidden">
              <div
                className="bg-accent h-2 transition-all duration-300"
                style={{
                  width: `${
                    campaignProgress.totalPlanned > 0
                      ? Math.min(100, Math.round((campaignProgress.sentCount / campaignProgress.totalPlanned) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          {campaignProgress.currentLeadEmail && campaignProgress.status === "running" && (
            <p className="text-xs text-muted-foreground">
              Current recipient: <strong className="text-foreground">{campaignProgress.currentLeadEmail}</strong> ({campaignProgress.currentLeadCompany})
            </p>
          )}

          {campaignProgress.logs && campaignProgress.logs.length > 0 && (
            <div className="p-2.5 rounded bg-background/80 border border-border text-[11px] font-mono space-y-1 max-h-28 overflow-y-auto">
              {campaignProgress.logs.slice(-5).map((log: any, idx: number) => (
                <div key={idx} className="text-muted-foreground flex items-center gap-1.5">
                  <span className="text-accent">&gt;</span>
                  <span>{log.message}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* SMTP Live Status Banner */}
      <div className="flex items-center justify-between p-3.5 rounded-xl border text-xs shadow-sm bg-accent/5 border-accent/30 text-foreground">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-accent/20 text-accent">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold text-foreground flex items-center gap-2">
              <span>SMTP Outreach Engine</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase bg-accent/20 text-accent">
                Direct SMTP
              </span>
            </p>
            <p className="text-muted-foreground mt-0.5">
              Dispatches authenticated B2B commercial inquiries via Gmail SMTP with human-like delays, CAN-SPAM compliance, and catalog attachments.
            </p>
          </div>
        </div>

        <div className="text-xs text-muted-foreground font-mono">
          Pool: Active (Port 587 TLS)
        </div>
      </div>

      {/* Connection & Throttle Card */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 md:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 shrink-0">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-foreground">
                  Sender: {settings?.senderEmail || "SMTP Transport"}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent/20 text-accent">
                  SMTP Active
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Authenticated Gmail SMTP relay with DKIM, SPF &amp; CAN-SPAM compliance headers
              </p>
            </div>
          </div>

          <div className="sm:text-right space-y-1">
            <div className="text-xs text-muted-foreground">
              Daily Limit:{" "}
              <strong className="text-foreground font-mono">
                {sentToday} / {effectiveDailyCap}
              </strong>{" "}
              ({remainingBudget} left)
            </div>
            <div className="w-40 sm:w-48 h-2 rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-500"
                style={{
                  width: `${Math.min(100, Math.round((sentToday / Math.max(1, effectiveDailyCap)) * 100))}%`,
                }}
              />
            </div>
          </div>
        </Card>

        <Card className="p-4 flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-xs uppercase font-semibold text-muted-foreground">Qualified Recipients</span>
            <div className="text-xl font-bold font-mono text-accent">
              {eligibleRecipients.length} Buyers
            </div>
            <p className="text-[11px] text-muted-foreground">
              Valid Email + B2B Verified + Uncontacted
              {excludedValidEmailLeads.length > 0 && ` • ${excludedValidEmailLeads.length} valid-email excluded`}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-accent/10 text-accent flex items-center justify-center">
            <Send className="w-4 h-4" />
          </div>
        </Card>
      </div>

      {/* Recipient Queue & Valid-Email Visibility Card */}
      <Card className="p-0 overflow-hidden">
        <div className="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Outreach Recipients Queue</h3>
            <p className="text-xs text-muted-foreground">
              Leads must have a Verified Valid email and B2B classification to be queued automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {products.length > 0 && (
              <Select value={selectedProduct} onValueChange={setSelectedProduct}>
                <SelectTrigger className="h-8 text-xs w-48">
                  <SelectValue placeholder="All Products" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Products</SelectItem>
                  {products.map((p) => (
                    <SelectItem key={p.product} value={p.product}>
                      {p.product} ({p.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <div className="flex items-center rounded-lg bg-secondary/50 p-0.5 border border-border">
              <button
                type="button"
                onClick={() => setRecipientTab("qualified")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  recipientTab === "qualified"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Qualified ({eligibleRecipients.length})
              </button>
              <button
                type="button"
                onClick={() => setRecipientTab("excluded")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  recipientTab === "excluded"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Excluded Valid Emails ({excludedValidEmailLeads.length})
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-secondary/50 border-b border-border sticky top-0">
                <th className="py-2.5 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Company</th>
                <th className="py-2.5 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Valid Email</th>
                <th className="py-2.5 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Product</th>
                <th className="py-2.5 px-4 font-semibold uppercase tracking-wider text-muted-foreground">AI Class</th>
                <th className="py-2.5 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Status</th>
                {recipientTab === "excluded" && (
                  <th className="py-2.5 px-4 text-right font-semibold uppercase tracking-wider text-muted-foreground">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(recipientTab === "qualified" ? eligibleRecipients : excludedValidEmailLeads).length === 0 ? (
                <tr>
                  <td colSpan={recipientTab === "excluded" ? 6 : 5} className="py-6 px-4 text-center text-muted-foreground">
                    {recipientTab === "qualified"
                      ? "No qualified B2B leads with valid uncontacted emails yet. Check 'Excluded Valid Emails' to approve unclassified leads."
                      : "All valid-email leads are qualified for outreach."}
                  </td>
                </tr>
              ) : (
                (recipientTab === "qualified" ? eligibleRecipients : excludedValidEmailLeads).map((lead) => {
                  const reasonLabel =
                    lead.aiClass === null
                      ? "Unclassified (Needs B2B approval)"
                      : lead.aiClass === "consumer"
                      ? "Filtered as Consumer"
                      : lead.emailStatus !== "not_sent"
                      ? `Status: ${lead.emailStatus}`
                      : "Ready";

                  return (
                    <tr key={lead.id} className="hover:bg-secondary/30 transition-colors">
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-foreground">{lead.company}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {[lead.city, lead.state].filter(Boolean).join(", ") || lead.country}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-accent">{lead.email}</td>
                      <td className="py-2.5 px-4 text-muted-foreground">{lead.product || "Singing Bowls"}</td>
                      <td className="py-2.5 px-4">
                        {lead.aiClass === "b2b" ? (
                          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">B2B Buyer</Badge>
                        ) : lead.aiClass === "consumer" ? (
                          <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">Consumer</Badge>
                        ) : (
                          <Badge variant="outline">Unclassified</Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-muted-foreground">{reasonLabel}</td>
                      {recipientTab === "excluded" && (
                        <td className="py-2.5 px-4 text-right">
                          {lead.aiClass !== "b2b" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                updateLeadMutation.mutate({
                                  id: lead.id,
                                  aiClass: "b2b",
                                  aiConfidence: 1.0,
                                  aiReasoning: "Manually approved as B2B buyer from Outreach section.",
                                });
                                toast.success(`Marked ${lead.company} as B2B Buyer`);
                              }}
                            >
                              Approve as B2B
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Main Composer & Live Merge Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="space-y-4">
          <CardHeader className="p-0">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Personalized Email Composer</CardTitle>
              <span className="text-xs text-muted-foreground">Dynamic Token Merge</span>
            </div>
            <CardDescription>
              Write outreach copy. Tokens will be automatically substituted per recipient.
            </CardDescription>
          </CardHeader>

          {/* Merge Tokens Chips */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-muted-foreground block">
              Click to insert personalization token:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[
                "{{company_name}}",
                "{{contact_name}}",
                "{{product}}",
                "{{country}}",
                "{{state}}",
              ].map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() => insertToken(token)}
                  className="px-2.5 py-1 rounded bg-secondary hover:bg-accent/15 hover:text-accent font-mono text-[11px] text-muted-foreground border border-border transition-colors cursor-pointer"
                >
                  + {token}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground">Subject Line</label>
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Artisanal Singing Bowls for {{company_name}}"
              className="text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground">
              Email Body Template (RFC 2822 Alternative)
            </label>
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={11}
              className="font-sans text-xs leading-relaxed"
            />
          </div>

          {/* PDF Attachment Dropzone */}
          <div className="space-y-2 pt-1 border-t border-border">
            <label className="text-xs font-semibold text-muted-foreground flex items-center justify-between">
              <span>Attached Product Presentation / Catalog</span>
              <span className="text-[11px] text-accent">PDF Deliverable</span>
            </label>

            <input
              type="file"
              ref={fileInputRef}
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={handleFileUpload}
            />

            {attachment ? (
              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/60 border border-accent/30">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-red-500/10 text-red-400 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="text-xs">
                    <p className="font-medium text-foreground">{attachment.name}</p>
                    <p className="font-mono text-muted-foreground">{attachment.size}</p>
                  </div>
                </div>

                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleRemoveAttachment}
                  className="h-7 px-2 text-destructive hover:text-destructive"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-border rounded-lg p-4 text-center cursor-pointer hover:border-accent hover:bg-accent/5 transition-colors"
              >
                {isUploading ? (
                  <div className="flex items-center justify-center gap-2 py-1">
                    <Loader2 className="w-4 h-4 animate-spin text-accent" />
                    <span className="text-xs text-muted-foreground">Uploading catalog PDF...</span>
                  </div>
                ) : (
                  <>
                    <Paperclip className="w-5 h-5 text-muted-foreground mx-auto mb-1" />
                    <p className="text-xs font-medium text-foreground">Click to upload product catalog PDF</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">PDF format, up to 10MB</p>
                  </>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Live Preview Column */}
        <div className="space-y-4">
          <Card className="h-full flex flex-col justify-between">
            <CardHeader className="p-0 pb-3 border-b border-border">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">Live Recipient Preview</CardTitle>
                <span className="text-[11px] font-mono text-accent">
                  Simulating: {sampleLead?.company || "Sample Buyer"}
                </span>
              </div>
              <CardDescription>
                How this email will render in the buyer&apos;s Gmail / Outlook client
              </CardDescription>
            </CardHeader>

            <div className="flex-1 py-3 space-y-3 text-xs overflow-y-auto max-h-[460px]">
              <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">To:</span>
                  <span className="font-mono text-foreground font-medium">
                    {sampleLead?.contactName || "Marcus Vance"} &lt;{sampleLead?.email || "marcus@wholesale.com"}&gt;
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">From:</span>
                  <span className="text-foreground">
                    {settings?.senderName || "Avinash Singh"} &lt;{gmailStatus?.email || settings?.senderEmail || "exportleads.demo@gmail.com"}&gt;
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-border">
                  <span className="text-muted-foreground">Subject:</span>
                  <span className="font-semibold text-accent truncate max-w-sm">{previewSubject}</span>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-card border border-border whitespace-pre-line text-foreground/90 font-sans leading-relaxed text-xs">
                {previewBody}
              </div>

              {attachment && (
                <div className="flex items-center gap-2 p-2 rounded-lg bg-secondary/40 border border-border text-[11px]">
                  <FileText className="w-3.5 h-3.5 text-red-400" />
                  <span className="font-medium text-foreground">{attachment.name}</span>
                  <span className="font-mono text-muted-foreground">({attachment.size})</span>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-border flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Verify formatting before mass sending</span>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSendTestEmail}
                disabled={isTesting}
                className="text-xs h-8 gap-1.5"
              >
                {isTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                <span>Send Test Email to Me</span>
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* Deliverability Safeguards & Spam Risk Card */}
      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <CardTitle className="text-sm flex items-center gap-2">
              <Shield className="w-4 h-4 text-accent" />
              Deliverability Safeguards &amp; Anti-Spam Controls
            </CardTitle>
            <CardDescription>
              Engineered to protect domain reputation and prevent spam blocks
            </CardDescription>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">Calculated Spam Risk:</span>
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-secondary border border-border">
              <span
                className={`text-xs font-bold font-mono ${
                  spamEval.level === "Low"
                    ? "text-accent"
                    : spamEval.level === "Medium"
                    ? "text-warning"
                    : "text-destructive"
                }`}
              >
                {spamEval.level} ({spamEval.score}/100)
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div className="p-3 rounded-lg bg-secondary/30 border border-border space-y-1.5">
            <div className="flex justify-between items-center">
              <span className="font-medium text-foreground">Daily Send Cap</span>
              <span className="font-mono font-bold text-accent">{safeguards.dailyCap} emails/day</span>
            </div>
            <Input
              type="number"
              value={safeguards.dailyCap}
              onChange={(e) => setSafeguards({ ...safeguards, dailyCap: parseInt(e.target.value) || 20 })}
              max={50}
              min={5}
              className="h-8 text-xs font-mono"
            />
            <p className="text-[11px] text-muted-foreground">Maximum recommended for export cold emails is 40.</p>
          </div>

          <div className="p-3 rounded-lg bg-secondary/30 border border-border space-y-1.5">
            <div className="flex justify-between items-center">
              <span className="font-medium text-foreground">Delay Between Emails</span>
              <span className="font-mono font-bold text-accent">{safeguards.delayMin}s - {safeguards.delayMax}s</span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                value={safeguards.delayMin}
                onChange={(e) => setSafeguards({ ...safeguards, delayMin: parseInt(e.target.value) || 30 })}
                className="h-8 text-xs font-mono"
              />
              <span className="text-muted-foreground">to</span>
              <Input
                type="number"
                value={safeguards.delayMax}
                onChange={(e) => setSafeguards({ ...safeguards, delayMax: parseInt(e.target.value) || 120 })}
                className="h-8 text-xs font-mono"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">Jittered random intervals emulate human typing.</p>
          </div>

          <div className="p-3 rounded-lg bg-secondary/30 border border-border space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">Gradual Warm-Up Mode</span>
              <Switch
                checked={safeguards.warmUpMode}
                onCheckedChange={(c) => setSafeguards({ ...safeguards, warmUpMode: c })}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">Skip Already Contacted</span>
              <Switch
                checked={safeguards.skipAlreadyContacted}
                onCheckedChange={(c) => setSafeguards({ ...safeguards, skipAlreadyContacted: c })}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">Auto-Stop if Bounce &gt; 5%</span>
              <Switch
                checked={safeguards.autoStopBounce}
                onCheckedChange={(c) => setSafeguards({ ...safeguards, autoStopBounce: c })}
              />
            </div>
          </div>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs text-muted-foreground flex items-center gap-2">
            <Info className="w-4 h-4 text-accent" />
            <span>
              Ready to send to <strong className="text-foreground">{queueCount}</strong> qualified buyers today ({remainingBudget} daily allowance remaining).
            </span>
          </div>

          <Button
            size="lg"
            disabled={isSending || queueCount === 0}
            onClick={() => {
              setConfirmDialogOpen(true);
            }}
            className="w-full sm:w-auto min-w-[220px] gap-2 font-semibold bg-accent text-accent-foreground hover:bg-accent/90"
          >
            {isSending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Queueing Outreach...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>Launch Outreach ({queueCount} Buyers)</span>
              </>
            )}
          </Button>
        </div>
      </Card>

      {/* Confirmation Dialog */}
      <AlertDialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start Cold Outreach Campaign?</AlertDialogTitle>
            <AlertDialogDescription>
              You are about to queue{" "}
              <strong className="text-foreground">
                {queueCount} personalized emails
              </strong>{" "}
              {attachment ? (
                <>
                  with <strong>{attachment.name}</strong> ({attachment.size}) attached.
                </>
              ) : (
                "without any PDF attachment."
              )}
              <br /><br />
              All deliverability throttles ({safeguards.delayMin}-{safeguards.delayMax}s delay, daily cap of {effectiveDailyCap}) will be automatically applied.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Review Draft</AlertDialogCancel>
            <AlertDialogAction onClick={handleStartCampaign}>
              Yes, Queue Emails
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
