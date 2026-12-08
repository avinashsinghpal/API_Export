"use client";

import * as React from "react";
import {
  CheckCircle2,
  XCircle,
  Play,
  RotateCcw,
  MailCheck,
  ServerOff,
  AtSign,
  ShieldAlert,
} from "lucide-react";
import { MetricCard } from "@/components/dashboard/metric-card";
import { ValidationDonutChart } from "@/components/dashboard/charts/validation-donut-chart";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useLeadsQuery, useValidateEmailsMutation, useUpdateLeadMutation } from "@/lib/hooks/use-export-leads";
import { toast } from "sonner";

export function ValidationSection() {
  const { data, isLoading } = useLeadsQuery({ limit: 10000 });
  const validateEmailsMutation = useValidateEmailsMutation();
  const updateLeadMutation = useUpdateLeadMutation();

  const [isValidating, setIsValidating] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [activeTableTab, setActiveTableTab] = React.useState<"valid" | "invalid">("valid");

  const leads = data?.leads || [];
  const totalChecked = leads.filter((l) => l.emailValid !== null).length;
  const validLeads = leads.filter((l) => l.emailValid === true);
  const validCount = validLeads.length;
  const invalidLeads = leads.filter((l) => l.emailValid === false);

  const handleRunValidation = async () => {
    setIsValidating(true);
    setProgress(20);

    const timer = setInterval(() => {
      setProgress((prev) => (prev < 90 ? prev + 25 : prev));
    }, 300);

    try {
      const res = await validateEmailsMutation.mutateAsync();
      clearInterval(timer);
      setProgress(100);
      setIsValidating(false);
      toast.success("Email Hygiene Complete!", {
        description: res.message,
      });
    } catch (err: any) {
      clearInterval(timer);
      setIsValidating(false);
      toast.error(err.message || "Failed to validate emails");
    }
  };

  const handleRestore = (lead: any) => {
    updateLeadMutation.mutate({
      id: lead.id,
      emailValid: true,
      emailValidationReason: undefined,
    });
    toast.success(`Restored ${lead.company} to active outreach list.`);
  };

  return (
    <div className="space-y-6 animate-fade-in-slide">
      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard
          index={0}
          title="Total Inboxes Checked"
          value={totalChecked}
          subtitle="RFC-822 Syntax & DNS Lookup"
          icon={MailCheck}
          trend="neutral"
        />
        <MetricCard
          index={1}
          title="Verified Valid Mailboxes"
          value={validCount}
          change={`${totalChecked > 0 ? Math.round((validCount / totalChecked) * 100) : 0}% Deliverable`}
          subtitle="Passed MX and SMTP check"
          icon={CheckCircle2}
          trend="up"
        />
        <MetricCard
          index={2}
          title="Purged / High Risk"
          value={invalidLeads.length}
          change="Safeguards Triggered"
          subtitle="Spam traps & dead domains"
          icon={XCircle}
          trend="down"
        />
      </div>

      {/* Main Validation Dashboard */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Deliverability Breakdown</CardTitle>
              <CardDescription>
                Categorization of healthy vs risky email contacts in your database
              </CardDescription>
            </div>
            <Button
              variant="accent"
              size="sm"
              onClick={handleRunValidation}
              disabled={isValidating}
              className="gap-1.5 text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isValidating ? "Pinging DNS..." : "Run Hygiene Scan"}</span>
            </Button>
          </CardHeader>

          {isValidating && (
            <div className="px-6 py-2 space-y-1.5">
              <div className="flex justify-between text-xs font-mono text-accent">
                <span>Pinging Mail Exchange Servers & resolving MX records...</span>
                <span>{progress}%</span>
              </div>
              <Progress value={progress} />
            </div>
          )}

          <CardContent className="pt-4">
            <ValidationDonutChart leads={leads as any} />
          </CardContent>
        </Card>

        {/* Deliverability Rules Card */}
        <Card className="space-y-4">
          <CardHeader>
            <CardTitle className="text-sm">Hygiene Rule Engine</CardTitle>
            <CardDescription>Automated rules protecting Gmail sender reputation</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs">
            <div className="flex items-start gap-2.5 p-2 rounded-lg bg-secondary/40 border border-border">
              <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">RFC-822 Syntax Enforcement</p>
                <p className="text-muted-foreground">Blocks malformed emails, spaces, double dots.</p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 p-2 rounded-lg bg-secondary/40 border border-border">
              <ServerOff className="w-4 h-4 text-chart-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">Live MX Record Resolution</p>
                <p className="text-muted-foreground">Validates destination mail server DNS routing.</p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 p-2 rounded-lg bg-secondary/40 border border-border">
              <ShieldAlert className="w-4 h-4 text-chart-3 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">Disposable Domain Blocklist</p>
                <p className="text-muted-foreground">Filters temp-mail, 10minutemail, bot accounts.</p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 p-2 rounded-lg bg-secondary/40 border border-border">
              <AtSign className="w-4 h-4 text-chart-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">Role Account Quarantine</p>
                <p className="text-muted-foreground">Flags abuse@, postmaster@, noreply@ inboxes.</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Validated & Quarantined Email Contacts Table */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle>
              {activeTableTab === "valid" ? "Verified Valid Mailboxes" : "Purged & Quarantined Contacts"}
            </CardTitle>
            <CardDescription>
              {activeTableTab === "valid"
                ? "Deliverable email addresses that passed RFC syntax, disposable blocklist, and DNS MX checks"
                : "Contacts excluded from cold email outreach to keep bounce rate < 3%"}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-secondary/50 p-0.5 border border-border">
              <button
                type="button"
                onClick={() => setActiveTableTab("valid")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTableTab === "valid"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Valid Emails ({validCount})
              </button>
              <button
                type="button"
                onClick={() => setActiveTableTab("invalid")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTableTab === "invalid"
                    ? "bg-destructive text-destructive-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Purged / High Risk ({invalidLeads.length})
              </button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            {activeTableTab === "valid" ? (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-secondary/50 border-b border-border sticky top-0">
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Company</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Verified Email</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Product</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">AI Class</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Validation Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {validLeads.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 px-4 text-center text-muted-foreground">
                        {isLoading ? "Loading validated mailboxes..." : "No verified valid mailboxes found yet."}
                      </td>
                    </tr>
                  ) : (
                    validLeads.map((lead) => (
                      <tr key={lead.id} className="hover:bg-secondary/30 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-medium text-foreground">{lead.company}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {[lead.city, lead.state].filter(Boolean).join(", ") || lead.country}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono text-accent">{lead.email}</td>
                        <td className="py-3 px-4 text-muted-foreground">{lead.product || "Singing Bowls"}</td>
                        <td className="py-3 px-4">
                          {lead.aiClass === "b2b" ? (
                            <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">B2B Buyer</Badge>
                          ) : lead.aiClass === "consumer" ? (
                            <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">Consumer</Badge>
                          ) : (
                            <Badge variant="outline">Unclassified</Badge>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                            {lead.emailValidationReason || "MX & RFC Valid"}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-secondary/50 border-b border-border sticky top-0">
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Company</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Flagged Email</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Detection Reason</th>
                    <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Risk Category</th>
                    <th className="py-3 px-4 text-right font-semibold uppercase tracking-wider text-muted-foreground">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {invalidLeads.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 px-4 text-center text-muted-foreground">
                        No purged or high-risk email contacts.
                      </td>
                    </tr>
                  ) : (
                    invalidLeads.map((lead) => {
                      const reason = lead.emailValidationReason || "syntax_invalid";
                      return (
                        <tr key={lead.id} className="hover:bg-secondary/30 transition-colors">
                          <td className="py-3 px-4 font-medium text-foreground">{lead.company}</td>
                          <td className="py-3 px-4 font-mono text-destructive">{lead.email}</td>
                          <td className="py-3 px-4">
                            {reason === "no_mx_record" && <span className="text-chart-4 font-medium">No MX record on domain</span>}
                            {reason === "disposable_domain" && <span className="text-chart-3 font-medium">Disposable temp-email provider</span>}
                            {reason === "syntax_invalid" && <span className="text-destructive font-medium">RFC Syntax malformed</span>}
                            {reason.includes("role") && <span className="text-chart-5 font-medium">Generic role inbox (postmaster/admin)</span>}
                            {reason !== "no_mx_record" &&
                              reason !== "disposable_domain" &&
                              reason !== "syntax_invalid" &&
                              !reason.includes("role") && <span className="text-muted-foreground font-medium">{reason}</span>}
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant="destructive">High Bounce Risk</Badge>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleRestore(lead)}
                              className="h-7 text-xs gap-1 hover:text-accent"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restore</span>
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
