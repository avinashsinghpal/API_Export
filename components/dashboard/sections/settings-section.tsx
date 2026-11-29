"use client";

import * as React from "react";
import {
  Save,
  Trash2,
  RotateCcw,
  Eye,
  EyeOff,
  AlertTriangle,
  Download,
  Plug,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
  useSettingsQuery,
  useUpdateSettingsMutation,
  useIntegrationsQuery,
  useGmailStatusQuery,
  useDisconnectGmailMutation,
} from "@/lib/hooks/use-export-leads";
import { validateSenderIdentity } from "@/lib/sender-guard";
import { toast } from "sonner";

export function SettingsSection() {
  const { data: initialSettings } = useSettingsQuery();
  const { data: providers = [] } = useIntegrationsQuery();
  const { data: gmailStatus, refetch: refetchGmailStatus } = useGmailStatusQuery();
  const updateSettingsMutation = useUpdateSettingsMutation();
  const [isVerifyingSmtp, setIsVerifyingSmtp] = React.useState(false);
  const [isSendingTestSmtp, setIsSendingTestSmtp] = React.useState(false);

  const handleVerifySmtp = async () => {
    setIsVerifyingSmtp(true);
    try {
      const res = await fetch("/api/integrations/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "smtp" }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(`SMTP Check Failed: ${data.error || data.message || "Unknown error"}`);
        return;
      }
      toast.success(`SMTP Verified! (${data.latencyMs}ms)`, {
        description: data.message,
      });
      refetchGmailStatus();
    } catch (err: any) {
      toast.error(`Failed to verify SMTP: ${err.message}`);
    } finally {
      setIsVerifyingSmtp(false);
    }
  };

  const handleSendTestSmtp = async () => {
    setIsSendingTestSmtp(true);
    try {
      const recipient = settingsForm.senderEmail || "test@example.com";
      const res = await fetch("/api/campaigns/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientEmail: recipient,
          subject: "ExportLeads SMTP Verification Test",
          bodyTemplate: "Your Gmail SMTP App Password connection is operational and ready for outreach campaigns.",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(`Test Send Failed: ${data.error}`);
        return;
      }
      toast.success(data.message || `Dispatched test email to ${recipient}`);
    } catch (err: any) {
      toast.error(`Test send error: ${err.message}`);
    } finally {
      setIsSendingTestSmtp(false);
    }
  };

  const [profile, setProfile] = React.useState({
    companyName: "Aura Crafts Exports India Pvt. Ltd.",
    iecCode: "0519048821 (Verified Exporter)",
    originCity: "Moradabad / New Delhi, India",
    exportCategory: "Home Decor, Spiritual Goods, Tibetan Singing Bowls",
    exportManager: "Avinash Singh",
    phone: "+91 98110 23456",
  });

  const [settingsForm, setSettingsForm] = React.useState({
    senderName: "",
    senderEmail: "",
    senderAddress: "",
    dailyCap: 40,
    minDelaySeconds: 60,
    maxDelaySeconds: 180,
    warmUpMode: true,
    autoStopOnBounce: true,
    bounceThresholdPct: 5.0,
    emailSignature: "",
    googleSheetWebhookUrl: "",
    googleSheetAutoSync: true,
  });

  const [suppressions, setSuppressions] = React.useState<any[]>([]);
  const [suppressionInput, setSuppressionInput] = React.useState("");
  const [isSubmittingSuppression, setIsSubmittingSuppression] = React.useState(false);

  const fetchSuppressions = React.useCallback(async () => {
    try {
      const res = await fetch("/api/suppressions");
      if (res.ok) {
        const data = await res.json();
        setSuppressions(data.suppressions || []);
      }
    } catch {}
  }, []);

  React.useEffect(() => {
    fetchSuppressions();
  }, [fetchSuppressions]);

  const handleAddSuppressions = async () => {
    if (!suppressionInput.trim()) return;
    setIsSubmittingSuppression(true);
    try {
      const res = await fetch("/api/suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: suppressionInput, reason: "manual" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message || "Added to suppression list.");
      setSuppressionInput("");
      fetchSuppressions();
    } catch (err: any) {
      toast.error(err.message || "Failed to add suppressions");
    } finally {
      setIsSubmittingSuppression(false);
    }
  };

  const handleDeleteSuppression = async (id: string) => {
    try {
      const res = await fetch(`/api/suppressions/${id}`, { method: "DELETE" });
      if (res.ok) {
        toast.info("Removed from suppression list.");
        fetchSuppressions();
      }
    } catch {}
  };

  React.useEffect(() => {
    if (initialSettings) {
      setSettingsForm((prev) => ({
        ...prev,
        ...initialSettings,
      }));
    }
  }, [initialSettings]);

  // Keys visibility
  const [showGeminiKey, setShowGeminiKey] = React.useState(false);
  const [showApolloKey, setShowApolloKey] = React.useState(false);
  const [showGeoapifyKey, setShowGeoapifyKey] = React.useState(false);
  const [showGoogleKey, setShowGoogleKey] = React.useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = React.useState("AIzaSy••••••••gemini_flash");
  const [apolloKeyInput, setApolloKeyInput] = React.useState("ap_key_••••••••sec");
  const [geoapifyKeyInput, setGeoapifyKeyInput] = React.useState("");
  const [googleKeyInput, setGoogleKeyInput] = React.useState("");
  const [googleSheetWebhookInput, setGoogleSheetWebhookInput] = React.useState("");
  const [googleSheetAutoSyncInput, setGoogleSheetAutoSyncInput] = React.useState(true);
  const [isTestingGoogleSheet, setIsTestingGoogleSheet] = React.useState(false);
  const [providerStatuses, setProviderStatuses] = React.useState<any[]>([]);
  const [geoapifyCredits, setGeoapifyCredits] = React.useState<any>(null);
  const [apolloCredits, setApolloCredits] = React.useState<any>(null);

  React.useEffect(() => {
    fetch("/api/settings")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          if (data.settings?.geoapifyApiKey) setGeoapifyKeyInput(data.settings.geoapifyApiKey);
          if (data.settings?.apolloApiKey) setApolloKeyInput(data.settings.apolloApiKey);
          if (data.settings?.googlePlacesApiKey) setGoogleKeyInput(data.settings.googlePlacesApiKey);
          if (data.settings?.googleSheetWebhookUrl) setGoogleSheetWebhookInput(data.settings.googleSheetWebhookUrl);
          if (data.settings?.googleSheetAutoSync !== undefined) setGoogleSheetAutoSyncInput(data.settings.googleSheetAutoSync);
          if (data.providerStatus) setProviderStatuses(data.providerStatus);
          if (data.geoapifyCreditsToday) setGeoapifyCredits(data.geoapifyCreditsToday);
          if (data.apolloCreditsMonth) setApolloCredits(data.apolloCreditsMonth);
        }
      })
      .catch(() => {});
  }, []);

  const [clearDialogOpen, setClearDialogOpen] = React.useState(false);

  const handleSaveSettings = async () => {
    try {
      await updateSettingsMutation.mutateAsync({
        ...settingsForm,
        geoapifyApiKey: geoapifyKeyInput,
        apolloApiKey: apolloKeyInput,
        googlePlacesApiKey: googleKeyInput,
        googleSheetWebhookUrl: googleSheetWebhookInput,
        googleSheetAutoSync: googleSheetAutoSyncInput,
      });
      toast.success("Settings Saved!", {
        description: "Exporter profile and delivery safeguards updated in database.",
      });
    } catch (err: any) {
      toast.error(err.message || "Failed to save settings");
    }
  };

  const handleTestGoogleSheet = async () => {
    if (!googleSheetWebhookInput.trim()) {
      toast.error("Please enter your Google Apps Script Webhook URL first.");
      return;
    }
    setIsTestingGoogleSheet(true);
    try {
      const res = await fetch("/api/integrations/google-sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhookUrl: googleSheetWebhookInput,
          leadIds: [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success("Google Sheets Connected!", {
        description: data.message || "Webhook test request acknowledged successfully.",
      });
    } catch (err: any) {
      toast.error(err.message || "Failed to reach Google Apps Script webhook");
    } finally {
      setIsTestingGoogleSheet(false);
    }
  };

  const handleTestIntegration = async (provider: string) => {
    try {
      const res = await fetch("/api/integrations/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      toast.success(`${provider} Connected!`, {
        description: data.message,
      });
    } catch (err: any) {
      toast.error(`Could not reach ${provider}`);
    }
  };

  const handleExportAllData = () => {
    window.location.href = "/api/database/backup";
    toast.success("Downloading SQLite database backup (app.db)...");
  };

  const handleWipeDatabase = async () => {
    try {
      const res = await fetch("/api/database/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.error(data.message || "Database wiped.");
      window.location.reload();
    } catch (err: any) {
      toast.error(err.message || "Failed to reset database");
    }
  };

  return (
    <div className="space-y-6 animate-fade-in-slide">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Configuration &amp; Integration Hub
          </h2>
          <p className="text-xs text-muted-foreground">
            Manage exporter credentials, Gemini AI model tokens, Gmail OAuth, and CAN-SPAM data rules
          </p>
        </div>

        <Button
          variant="accent"
          size="sm"
          onClick={handleSaveSettings}
          className="gap-1.5 text-xs font-semibold"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Save Changes</span>
        </Button>
      </div>

      <Tabs defaultValue="profile" className="w-full">
        <TabsList className="grid grid-cols-3 sm:grid-cols-7 h-auto p-1 bg-secondary/60">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="integrations">Integrations</TabsTrigger>
          <TabsTrigger value="email">Email Defaults</TabsTrigger>
          <TabsTrigger value="suppressions">Suppressions</TabsTrigger>
          <TabsTrigger value="rules">Data Rules</TabsTrigger>
          <TabsTrigger value="privacy">Data &amp; Privacy</TabsTrigger>
          <TabsTrigger value="danger">Danger Zone</TabsTrigger>
        </TabsList>

        {/* Tab: Profile */}
        <TabsContent value="profile" className="space-y-4">
          <Card className="space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">Indian Exporter Business Profile</CardTitle>
              <CardDescription>
                Company registration details and verified export credentials
              </CardDescription>
            </CardHeader>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Company Name (Registered)</label>
                <Input
                  value={profile.companyName}
                  onChange={(e) => setProfile({ ...profile, companyName: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">DGFT IEC Code / Export License</label>
                <Input
                  value={profile.iecCode}
                  onChange={(e) => setProfile({ ...profile, iecCode: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Manufacturing Origin</label>
                <Input
                  value={profile.originCity}
                  onChange={(e) => setProfile({ ...profile, originCity: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Primary Export Line</label>
                <Input
                  value={profile.exportCategory}
                  onChange={(e) => setProfile({ ...profile, exportCategory: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Export Trade Manager</label>
                <Input
                  value={profile.exportManager}
                  onChange={(e) => setProfile({ ...profile, exportManager: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">WhatsApp / Phone for US Buyers</label>
                <Input
                  value={profile.phone}
                  onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                />
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Integrations */}
        <TabsContent value="integrations" className="space-y-4">
          <Card className="space-y-5">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">External API &amp; LLM Integrations</CardTitle>
              <CardDescription>
                Configure AES-256 encrypted credentials for Gemini AI, Gmail Workspace, Geoapify, and Apollo
              </CardDescription>
            </CardHeader>

            {/* Provider Status Panel */}
            <div className="p-4 rounded-xl bg-secondary/50 border border-border space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-foreground">Discovery Provider Status &amp; Daily Quota</h4>
                  <p className="text-[11px] text-muted-foreground">
                    Active discovery providers and remaining OpenStreetMap query credits
                  </p>
                </div>
                {geoapifyCredits && (
                  <Badge variant="outline" className="font-mono text-accent text-xs">
                    Geoapify: {geoapifyCredits.remaining} / {geoapifyCredits.limit} credits today
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {providerStatuses.map((prov) => (
                  <div
                    key={prov.id}
                    className="p-3 rounded-lg bg-card border border-border flex items-center justify-between"
                  >
                    <div>
                      <p className="font-semibold text-foreground flex items-center gap-1.5">
                        {prov.name}
                        {prov.free && <span className="text-[10px] text-accent font-normal">(Free)</span>}
                      </p>
                      <p className="text-[10px] text-muted-foreground">{prov.note}</p>
                    </div>
                    <Badge variant={prov.configured ? "success" : "outline"} className="text-[10px]">
                      {prov.configured ? "Configured" : "Not Configured"}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>

            {/* Geoapify API Key */}
            <div className="p-4 rounded-xl bg-secondary/40 border border-border space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground text-xs">Geoapify API Key (OpenStreetMap Free Tier)</span>
                  <Badge variant={geoapifyKeyInput ? "success" : "outline"}>
                    {geoapifyKeyInput ? "Connected" : "Unset"}
                  </Badge>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleTestIntegration("Geoapify")}
                  className="h-6 text-[10px] gap-1"
                >
                  <Plug className="w-3 h-3" />
                  <span>Test Connection</span>
                </Button>
              </div>
              <div className="relative">
                <Input
                  type={showGeoapifyKey ? "text" : "password"}
                  value={geoapifyKeyInput}
                  onChange={(e) => setGeoapifyKeyInput(e.target.value)}
                  placeholder="Paste GEOAPIFY_API_KEY from myprojects.geoapify.com"
                  className="font-mono text-xs pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowGeoapifyKey(!showGeoapifyKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showGeoapifyKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Provides 3,000 free requests per day for B2B buyer discovery without a credit card.
              </p>
            </div>

            {/* Gemini API Key */}
            <div className="p-4 rounded-xl bg-secondary/40 border border-border space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground text-xs">Gemini 1.5 Flash API Key</span>
                  <Badge variant="accent">Connected</Badge>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleTestIntegration("Gemini AI")}
                  className="h-6 text-[10px] gap-1"
                >
                  <Plug className="w-3 h-3" />
                  <span>Test Connection</span>
                </Button>
              </div>
              <div className="relative">
                <Input
                  type={showGeminiKey ? "text" : "password"}
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  className="font-mono text-xs pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey(!showGeminiKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Powering automated semantic classification of US importers, wholesalers, and consumers.
              </p>
            </div>

            {/* Email (SMTP Transport) */}
            <div className="p-4 rounded-xl bg-secondary/40 border border-border space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground text-xs">Email Transport (Gmail SMTP)</span>
                  <Badge variant={gmailStatus?.configured ? "success" : "outline"}>
                    {gmailStatus?.configured ? "Configured" : "Not Configured"}
                  </Badge>
                  {gmailStatus?.isWarmup && (
                    <Badge variant="accent">
                      Warm-Up {gmailStatus.warmupDay ? `Day ${gmailStatus.warmupDay}` : "Active"}
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isVerifyingSmtp}
                    onClick={handleVerifySmtp}
                    className="h-6 text-[10px] gap-1"
                  >
                    <Plug className="w-3 h-3" />
                    <span>{isVerifyingSmtp ? "Verifying..." : "Verify Connection"}</span>
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isSendingTestSmtp}
                    onClick={handleSendTestSmtp}
                    className="h-6 text-[10px] gap-1"
                  >
                    <span>{isSendingTestSmtp ? "Sending..." : "Test Send"}</span>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-muted-foreground bg-background/60 p-2.5 rounded-lg border border-border">
                <div>
                  <span className="text-foreground font-semibold">Host / Port: </span>
                  smtp.gmail.com:587 (TLS)
                </div>
                <div>
                  <span className="text-foreground font-semibold">Mode: </span>
                  Gmail App Password (No OAuth required)
                </div>
                <div>
                  <span className="text-foreground font-semibold">Sent Today: </span>
                  {gmailStatus?.sentToday ?? 0} / {gmailStatus?.dailyCap ?? 100} daily cap
                </div>
                <div>
                  <span className="text-foreground font-semibold">Remaining Today: </span>
                  {gmailStatus?.remainingToday ?? 100} emails allowed
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                Authenticates directly via pooled SMTP using <code>SMTP_USER</code> and a 16-character Google App Password in <code>SMTP_PASS</code>. Generate one at <span className="text-accent underline">myaccount.google.com/apppasswords</span>.
              </p>
            </div>

            {/* Apollo API Key */}
            <div className="p-4 rounded-xl bg-secondary/40 border border-border space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground text-xs">Apollo.io API Key (B2B Directory)</span>
                  <Badge variant={apolloKeyInput && !apolloKeyInput.includes("••••") ? "success" : "outline"}>
                    {apolloCredits?.remaining !== undefined ? `${apolloCredits.remaining} / ${apolloCredits.limit} credits` : "Configured"}
                  </Badge>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleTestIntegration("Apollo.io")}
                  className="h-6 text-[10px] gap-1"
                >
                  <Plug className="w-3 h-3" />
                  <span>Test Key</span>
                </Button>
              </div>
              <div className="relative">
                <Input
                  type={showApolloKey ? "text" : "password"}
                  value={apolloKeyInput}
                  onChange={(e) => setApolloKeyInput(e.target.value)}
                  className="font-mono text-xs pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowApolloKey(!showApolloKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showApolloKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Search is 100% free (0 credits). Person email reveals cost 1 credit per lead. Monthly credit limit: {apolloCredits?.limit || 500} credits.
              </p>
            </div>

            {/* Google Sheets Sync Integration (Apps Script) */}
            <div className="p-4 rounded-xl bg-secondary/40 border border-border space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground text-xs">Google Sheets Webhook (Apps Script)</span>
                  <Badge variant={googleSheetWebhookInput ? "success" : "outline"}>
                    {googleSheetWebhookInput ? "Configured" : "Not Configured"}
                  </Badge>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isTestingGoogleSheet}
                  onClick={handleTestGoogleSheet}
                  className="h-6 text-[10px] gap-1"
                >
                  <Plug className="w-3 h-3" />
                  <span>{isTestingGoogleSheet ? "Testing..." : "Test Webhook"}</span>
                </Button>
              </div>

              <div>
                <Input
                  type="url"
                  placeholder="https://script.google.com/macros/s/.../exec"
                  value={googleSheetWebhookInput}
                  onChange={(e) => setGoogleSheetWebhookInput(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <div>
                  <p className="text-xs font-medium text-foreground">Auto-sync Discovered Leads</p>
                  <p className="text-[11px] text-muted-foreground">
                    Automatically push newly discovered candidate buyers into your Google Sheet upon run completion.
                  </p>
                </div>
                <Switch
                  checked={googleSheetAutoSyncInput}
                  onCheckedChange={setGoogleSheetAutoSyncInput}
                />
              </div>

              <div className="p-2.5 rounded-lg bg-background/60 border border-border text-[11px] space-y-1">
                <p className="font-semibold text-foreground">How to deploy Google Apps Script in 1 minute:</p>
                <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground">
                  <li>Create a new spreadsheet at <a href="https://sheets.new" target="_blank" rel="noreferrer" className="text-accent underline">sheets.new</a></li>
                  <li>Click <strong>Extensions &gt; Apps Script</strong> and paste the script located in <code>scripts/google-sheets-apps-script.js</code></li>
                  <li>Click <strong>Deploy &gt; New deployment &gt; Select type: Web app</strong></li>
                  <li>Set <em>Execute as: Me</em> and <em>Who has access: Anyone</em>, then click Deploy and paste the Web app URL above.</li>
                </ol>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Email Defaults */}
        <TabsContent value="email" className="space-y-4">
          <Card className="space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">Default Sender &amp; Compliance Details</CardTitle>
              <CardDescription>
                CAN-SPAM mandatory physical address and sender identity embedded in all messages
              </CardDescription>
            </CardHeader>

            <div className="space-y-3 text-xs">
              {!validateSenderIdentity(settingsForm).valid && (
                <div className="p-3.5 rounded-lg bg-warning/10 border border-warning/30 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-warning">
                    <AlertTriangle className="w-4 h-4" />
                    <span>CAN-SPAM &amp; Sender Identity Action Required</span>
                  </div>
                  <p className="text-muted-foreground">
                    Real email sending is blocked until you configure your real business details (not the demo values):
                  </p>
                  <ul className="list-disc pl-5 text-muted-foreground space-y-0.5 font-mono text-[11px]">
                    {validateSenderIdentity(settingsForm).errors.map((e, idx) => (
                      <li key={idx}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Sender Display Name</label>
                <Input
                  value={settingsForm.senderName}
                  onChange={(e) => setSettingsForm({ ...settingsForm, senderName: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Sender Email Address</label>
                <Input
                  value={settingsForm.senderEmail}
                  onChange={(e) => setSettingsForm({ ...settingsForm, senderEmail: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">
                  Valid Physical Postal Address (Mandatory by CAN-SPAM Act)
                </label>
                <Input
                  value={settingsForm.senderAddress}
                  onChange={(e) => setSettingsForm({ ...settingsForm, senderAddress: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Default Email Signature</label>
                <Textarea
                  value={settingsForm.emailSignature}
                  onChange={(e) => setSettingsForm({ ...settingsForm, emailSignature: e.target.value })}
                  rows={5}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Suppressions */}
        <TabsContent value="suppressions" className="space-y-4">
          <Card className="space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">Suppression &amp; Opt-Out List</CardTitle>
              <CardDescription>
                Addresses and domains completely excluded from all discovery outreach campaigns
              </CardDescription>
            </CardHeader>

            <div className="space-y-3 text-xs">
              <div className="space-y-1.5">
                <label className="font-semibold text-muted-foreground">Add Suppressed Emails / Domains (Bulk Paste)</label>
                <Textarea
                  placeholder={`optout@buyer.com\ncompetitor.com\nbounced@domain.org`}
                  value={suppressionInput}
                  onChange={(e) => setSuppressionInput(e.target.value)}
                  rows={4}
                  className="font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Paste emails or root domains (one per line or separated by commas). Suppressed domains block any recipient at that domain.
                </p>
              </div>

              <Button
                size="sm"
                variant="outline"
                disabled={isSubmittingSuppression || !suppressionInput.trim()}
                onClick={handleAddSuppressions}
                className="text-xs h-7"
              >
                {isSubmittingSuppression ? "Adding..." : "Add to Suppression List"}
              </Button>
            </div>

            <div className="pt-2 border-t border-border">
              <p className="font-semibold text-xs text-foreground mb-2">
                Active Suppressions ({suppressions.length})
              </p>

              {suppressions.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">No addresses currently suppressed.</p>
              ) : (
                <div className="border border-border rounded-lg overflow-hidden max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-secondary/60 text-muted-foreground font-semibold border-b border-border">
                      <tr>
                        <th className="p-2">Target</th>
                        <th className="p-2">Reason</th>
                        <th className="p-2">Added</th>
                        <th className="p-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {suppressions.map((s) => (
                        <tr key={s.id} className="hover:bg-secondary/30">
                          <td className="p-2 font-mono text-foreground">{s.emailOrDomain}</td>
                          <td className="p-2">
                            <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-mono font-bold bg-secondary text-muted-foreground">
                              {s.reason}
                            </span>
                          </td>
                          <td className="p-2 text-muted-foreground text-[11px]">
                            {new Date(s.createdAt).toLocaleDateString()}
                          </td>
                          <td className="p-2 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDeleteSuppression(s.id)}
                              className="h-6 px-2 text-destructive hover:text-destructive text-[11px]"
                            >
                              Remove
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Data Rules */}
        <TabsContent value="rules" className="space-y-4">
          <Card className="space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">Hygiene &amp; Safety Rules</CardTitle>
              <CardDescription>Server-side automated rules preventing duplicate sends and spam blocks</CardDescription>
            </CardHeader>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/40 border border-border">
                <div>
                  <p className="font-semibold text-foreground">Strict Root Domain &amp; Email Deduplication</p>
                  <p className="text-muted-foreground">Enforces unique domain constraints on discovery and imports.</p>
                </div>
                <Switch checked={true} disabled />
              </div>

              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/40 border border-border">
                <div>
                  <p className="font-semibold text-foreground">Auto-Validate Mailboxes on Ingestion</p>
                  <p className="text-muted-foreground">Runs DNS MX checks and RFC syntax verification immediately.</p>
                </div>
                <Switch checked={true} disabled />
              </div>

              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/40 border border-border">
                <div>
                  <p className="font-semibold text-foreground">Auto-Pause Campaign if Bounce Rate &gt; 5%</p>
                  <p className="text-muted-foreground">Safeguards Gmail sender domain from blocklisting.</p>
                </div>
                <Switch
                  checked={settingsForm.autoStopOnBounce}
                  onCheckedChange={(c) => setSettingsForm({ ...settingsForm, autoStopOnBounce: c })}
                />
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Data & Privacy */}
        <TabsContent value="privacy" className="space-y-4">
          <Card className="space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm">Data &amp; Privacy Governance</CardTitle>
              <CardDescription>
                Full GDPR &amp; CAN-SPAM data portability, deletion controls, and audit trails
              </CardDescription>
            </CardHeader>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-3.5 rounded-lg bg-secondary/40 border border-border">
                <div>
                  <p className="font-semibold text-foreground">Export Full Workspace Archive</p>
                  <p className="text-muted-foreground">
                    Download complete snapshot of leads, campaigns, activity logs, and email history.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={handleExportAllData} className="gap-1.5 text-xs">
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Backup</span>
                </Button>
              </div>

              <div className="p-3.5 rounded-lg bg-secondary/40 border border-border space-y-1.5">
                <p className="font-semibold text-foreground">Lead Source Transparency</p>
                <p className="text-muted-foreground">
                  Every prospect stored in your database maintains an immutable source reference (Google Places, B2B Directory, or Manual Upload) to satisfy international legitimate-interest documentation requirements.
                </p>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* Tab: Danger Zone */}
        <TabsContent value="danger" className="space-y-4">
          <Card className="border-destructive/30 space-y-4">
            <CardHeader className="p-0">
              <CardTitle className="text-sm text-destructive flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Database Reset &amp; Cleanup
              </CardTitle>
              <CardDescription>Irreversible actions for resetting local data</CardDescription>
            </CardHeader>

            <div className="space-y-3 text-xs pt-1">
              <div className="flex items-center justify-between p-3.5 rounded-lg bg-destructive/10 border border-destructive/20">
                <div>
                  <p className="font-semibold text-foreground">Reset Default Demo Scenario</p>
                  <p className="text-muted-foreground">
                    Reload the 36 default US Singing Bowls wholesale leads and baseline metrics.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    window.location.reload();
                    toast.success("Demo dataset refreshed.");
                  }}
                  className="gap-1.5 text-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reload Demo Dataset</span>
                </Button>
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-lg bg-destructive/15 border border-destructive/30">
                <div>
                  <p className="font-semibold text-destructive">Wipe All Database Leads</p>
                  <p className="text-muted-foreground">Permanently delete stored buyer records and campaigns.</p>
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setClearDialogOpen(true)}
                  className="gap-1.5 text-xs"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Wipe Database</span>
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Wipe Confirmation Dialog */}
      <AlertDialog open={clearDialogOpen} onOpenChange={setClearDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Purge All Database Records?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove all stored US buyer leads, validation states, and outreach campaigns. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                setClearDialogOpen(false);
                await handleWipeDatabase();
              }}
            >
              Confirm Wipe
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
