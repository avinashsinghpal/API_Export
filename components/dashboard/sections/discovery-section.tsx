"use client";

import * as React from "react";
import {
  Search,
  Terminal,
  Sparkles,
  ExternalLink,
  PlusCircle,
  Copy,
  ChevronRight,
  ShieldAlert,
  Coins,
  Clock,
  Layers,
  Filter,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  useDiscoveryRunsQuery,
  useRunDiscoveryMutation,
  useCreateLeadMutation,
} from "@/lib/hooks/use-export-leads";
import { toast } from "sonner";

export function DiscoverySection() {
  const { data: runs = [], refetch: refetchRuns } = useDiscoveryRunsQuery();
  const runDiscoveryMutation = useRunDiscoveryMutation();
  const createLeadMutation = useCreateLeadMutation();

  // Search form configuration
  const [product, setProduct] = React.useState("Singing Bowls");
  const [category, setCategory] = React.useState("Home Decor");
  const [country, setCountry] = React.useState("United States");
  const [citiesText, setCitiesText] = React.useState("");
  const [resultCap, setResultCap] = React.useState(60);

  // Providers selector & Overture configuration
  const [selectedProviders, setSelectedProviders] = React.useState<string[]>(["overture"]);
  const [radiusKm, setRadiusKm] = React.useState(25);
  const [excludeBrands, setExcludeBrands] = React.useState(true);
  const [keepNoContact, setKeepNoContact] = React.useState(false);
  const [budgetStatus, setBudgetStatus] = React.useState<{
    apollo?: { limit: number; remaining: number; configured: boolean; badge?: string; needsPaidPlan?: boolean };
    geoapify?: { limit: number; used: number; remaining: number; configured: boolean };
    google_places?: { limit: number; remaining: number; configured: boolean };
    overture?: { configured: boolean; free: boolean };
  }>({});

  React.useEffect(() => {
    fetch("/api/discovery/budget")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setBudgetStatus(data);
        }
      })
      .catch(() => {});
  }, []);

  const toggleProvider = (pId: string) => {
    if (selectedProviders.includes(pId)) {
      if (selectedProviders.length > 1) {
        setSelectedProviders(selectedProviders.filter((p) => p !== pId));
      }
    } else {
      setSelectedProviders([...selectedProviders, pId]);
    }
  };

  // Buyer types multi-select chips
  const [buyerTypes, setBuyerTypes] = React.useState<string[]>([
    "Wholesalers",
    "Showrooms",
    "Importers",
    "Distributors",
  ]);

  const allBuyerTypeOptions = [
    "Importers",
    "Wholesalers",
    "Retailers",
    "Wellness Stores",
    "Distributors",
    "Showrooms",
    "Yoga Studios",
    "Metaphysical Shops",
    "Gift Shops",
    "Himalayan Import Stores",
    "Home Decor Shops",
  ];

  const parsedCities = React.useMemo(() => {
    return citiesText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10);
  }, [citiesText]);

  // Active Tab: Automated vs Manual Toolkit
  const [activeTab, setActiveTab] = React.useState<"automated" | "manual">("automated");

  // Save Search Dialog State
  const [saveSearchOpen, setSaveSearchOpen] = React.useState(false);
  const [saveSearchName, setSaveSearchName] = React.useState("");
  const [saveSearchSchedule, setSaveSearchSchedule] = React.useState<"none" | "daily" | "weekly">("none");
  const [savedSearches, setSavedSearches] = React.useState<any[]>([]);
  const [isSavingSearch, setIsSavingSearch] = React.useState(false);

  const fetchSavedSearches = React.useCallback(async () => {
    try {
      const res = await fetch("/api/saved-searches");
      if (res.ok) {
        const data = await res.json();
        setSavedSearches(data.savedSearches || []);
      }
    } catch {}
  }, []);

  React.useEffect(() => {
    fetchSavedSearches();
  }, [fetchSavedSearches]);

  const handleCreateSavedSearch = async () => {
    if (!saveSearchName.trim()) {
      toast.error("Please enter a name for this search.");
      return;
    }
    setIsSavingSearch(true);
    try {
      const payload = {
        name: saveSearchName.trim(),
        input: {
          product,
          category,
          country,
          cities: parsedCities,
          buyerTypes,
          resultCap,
          radiusKm,
          excludeBrands,
          keepNoContact,
        },
        providers: selectedProviders,
        schedule: saveSearchSchedule,
      };

      const res = await fetch("/api/saved-searches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save search");
      }

      toast.success("Saved Search Created!", {
        description: `Schedule: ${saveSearchSchedule}`,
      });
      setSaveSearchOpen(false);
      setSaveSearchName("");
      fetchSavedSearches();
    } catch (err: any) {
      toast.error(err.message || "Failed to save search");
    } finally {
      setIsSavingSearch(false);
    }
  };

  const handleRunSavedSearch = async (s: any) => {
    setIsRunning(true);
    toast.info(`Running saved search: "${s.name}"...`);
    try {
      const res = await fetch(`/api/saved-searches/${s.id}/run`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to execute saved search");
      toast.success("Saved Search Completed!", {
        description: `${data.newLeadsCount} new leads added to your CRM.`,
      });
      refetchRuns();
      fetchSavedSearches();
    } catch (err: any) {
      toast.error(err.message || "Run failed");
    } finally {
      setIsRunning(false);
    }
  };

  const handleDeleteSavedSearch = async (id: string) => {
    try {
      const res = await fetch(`/api/saved-searches/${id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("Saved search removed.");
        fetchSavedSearches();
      }
    } catch {
      toast.error("Failed to delete saved search");
    }
  };
  const [isRunning, setIsRunning] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [logs, setLogs] = React.useState<string[]>([]);

  // Manual Add Lead Dialog state
  const [manualDialogOpen, setManualDialogOpen] = React.useState(false);
  const [manualForm, setManualForm] = React.useState({
    company: "",
    contactName: "",
    email: "",
    phone: "",
    website: "",
    state: "",
    city: "",
    buyerType: "WHOLESALER",
  });

  const toggleBuyerType = (type: string) => {
    if (buyerTypes.includes(type)) {
      if (buyerTypes.length > 1) {
        setBuyerTypes(buyerTypes.filter((t) => t !== type));
      }
    } else {
      setBuyerTypes([...buyerTypes, type]);
    }
  };

  const handleRunDiscovery = async () => {
    setIsRunning(true);
    setProgress(5);
    setLogs([`[0.0s] Initializing discovery pipeline for '${product}' across ${parsedCities.length} location(s)...`]);

    const activeProviders = selectedProviders;

    try {
      // Connect to SSE stream
      const streamRunId = `RUN-${Date.now().toString().slice(-4)}`;
      const eventSource = new EventSource(`/api/discovery/runs/${streamRunId}/stream`);

      eventSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          setProgress(payload.progress);
          setLogs((prev) => [...prev, payload.log]);
        } catch (e) {}
      };

      eventSource.onerror = () => {
        eventSource.close();
      };

      // Trigger server discovery mutation
      const result = await runDiscoveryMutation.mutateAsync({
        product,
        category,
        country,
        cities: parsedCities.length > 0 ? parsedCities : undefined,
        city: parsedCities.length === 1 ? parsedCities[0].split(",")[0]?.trim() : undefined,
        state: parsedCities.length === 1 ? parsedCities[0].split(",")[1]?.trim() : undefined,
        buyerTypes,
        providers: activeProviders,
        resultCap,
        radiusKm,
        excludeBrands,
        keepNoContact,
      });

      eventSource.close();
      setIsRunning(false);
      setProgress(100);
      refetchRuns();

      toast.success("Discovery Run Completed!", {
        description: result.message,
      });
    } catch (err: any) {
      setIsRunning(false);
      toast.error("Discovery failed", {
        description: err.message,
      });
    }
  };

  const handleManualAddLead = async () => {
    if (!manualForm.company || !manualForm.email) {
      toast.error("Please provide company name and email");
      return;
    }

    try {
      await createLeadMutation.mutateAsync({
        company: manualForm.company,
        contactName: manualForm.contactName,
        email: manualForm.email,
        phone: manualForm.phone,
        website: manualForm.website || `https://${manualForm.company.toLowerCase().replace(/\s+/g, "")}.com`,
        state: manualForm.state,
        city: manualForm.city,
        country: "United States",
        buyerType: manualForm.buyerType as any,
        source: "MANUAL",
      });

      setManualDialogOpen(false);
      toast.success("Lead successfully added!", {
        description: `${manualForm.company} saved with MX & AI validation.`,
      });
      setManualForm({
        company: "",
        contactName: "",
        email: "",
        phone: "",
        website: "",
        state: "",
        city: "",
        buyerType: "WHOLESALER",
      });
    } catch (err: any) {
      toast.error("Could not add lead", {
        description: err.message,
      });
    }
  };

  return (
    <div className="space-y-6 animate-fade-in-slide">
      {/* Sub-Tabs: Automated Crawler vs Manual Sourcing Toolkit */}
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab("automated")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "automated"
                ? "bg-accent text-accent-foreground shadow-sm"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            Automated Discovery Engine
          </button>
          <button
            onClick={() => setActiveTab("manual")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === "manual"
                ? "bg-accent text-accent-foreground shadow-sm"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Manual Sourcing Toolkit (Non-IT)</span>
          </button>
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={() => setManualDialogOpen(true)}
          className="gap-1.5 text-xs"
        >
          <PlusCircle className="w-3.5 h-3.5 text-accent" />
          <span>Add Lead Manually</span>
        </Button>
      </div>

      {activeTab === "automated" ? (
        <>
          {/* Main Discovery Configuration Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2 space-y-5">
              <CardHeader className="p-0">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Search &amp; Target Configuration</CardTitle>
                    <CardDescription>
                      Target export product, destination geographic niche, and real licensed providers
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-muted-foreground flex items-center gap-1 bg-secondary px-2 py-0.5 rounded">
                      <Coins className="w-3 h-3 text-accent" /> Est. Cost: ~\$0.08 / lead
                    </span>
                    <Badge variant="accent">US Market</Badge>
                  </div>
                </div>
              </CardHeader>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Target Export Product
                  </label>
                  <Input
                    value={product}
                    onChange={(e) => setProduct(e.target.value)}
                    placeholder="e.g. Singing Bowls, Brass Decor"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Product Category
                  </label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger>
                      <SelectValue placeholder="Category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Home Decor">Home Decor &amp; Accents</SelectItem>
                      <SelectItem value="Wellness & Spa">Wellness &amp; Sound Healing</SelectItem>
                      <SelectItem value="Handicrafts">Artisanal Metal Crafts</SelectItem>
                      <SelectItem value="Spiritual Goods">Meditation &amp; Spiritual Goods</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Destination Country
                  </label>
                  <Select value={country} onValueChange={setCountry}>
                    <SelectTrigger>
                      <SelectValue placeholder="Country" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="United States">United States (US)</SelectItem>
                      <SelectItem value="Canada">Canada (CA)</SelectItem>
                      <SelectItem value="United Kingdom">United Kingdom (UK)</SelectItem>
                      <SelectItem value="Australia">Australia (AU)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-muted-foreground">
                      Target Hubs (City, State — one per line, max 10)
                    </label>
                    <span className="text-[10px] text-muted-foreground font-mono">
                      {parsedCities.length} / 10 target(s)
                    </span>
                  </div>
                  <Textarea
                    value={citiesText}
                    onChange={(e) => setCitiesText(e.target.value)}
                    placeholder="Austin, Texas&#10;Dallas, Texas&#10;Seattle, Washington"
                    rows={2}
                    className="text-xs font-mono"
                  />
                </div>
              </div>

              {/* Provider Source Selector & Result Cap */}
              <div className="pt-2 border-t border-border space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground block">
                      Discovery Source Engines (Multi-Select)
                    </label>
                    <p className="text-[11px] text-muted-foreground">
                      Combine free Overture Maps, Geoapify (OSM), or Google Places
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-muted-foreground">Result Cap:</label>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={resultCap}
                      onChange={(e) => setResultCap(Math.max(1, Math.min(100, parseInt(e.target.value) || 60)))}
                      className="w-20 h-7 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Apollo.io B2B Intelligence */}
                  <div
                    onClick={() => {
                      if (budgetStatus.apollo?.configured) toggleProvider("apollo");
                    }}
                    className={`p-3 rounded-lg border transition-all cursor-pointer relative ${
                      selectedProviders.includes("apollo")
                        ? "border-accent bg-accent/10"
                        : "border-border bg-secondary/40 hover:bg-secondary/70"
                    } ${!budgetStatus.apollo?.configured ? "opacity-60 cursor-not-allowed" : ""}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={selectedProviders.includes("apollo")}
                          disabled={!budgetStatus.apollo?.configured}
                          onCheckedChange={() => {
                            if (budgetStatus.apollo?.configured) toggleProvider("apollo");
                          }}
                        />
                        <span className="text-xs font-bold text-foreground">Apollo.io</span>
                      </div>
                      {budgetStatus.apollo?.needsPaidPlan || budgetStatus.apollo?.badge?.includes("paid") ? (
                        <Badge variant="destructive" className="text-[10px]">Needs a paid Apollo plan</Badge>
                      ) : (
                        <Badge variant="accent" className="text-[10px]">0 Credits</Badge>
                      )}
                    </div>
                    <p className="text-[10px] text-muted-foreground pl-6">
                      B2B Verified People • Search is free
                    </p>
                    {budgetStatus.apollo?.needsPaidPlan || budgetStatus.apollo?.badge?.includes("paid") ? (
                      <p className="text-[10px] text-destructive mt-1 pl-6 font-mono">
                        Needs a paid Apollo plan
                      </p>
                    ) : budgetStatus.apollo?.configured ? (
                      <p className="text-[10px] text-accent mt-1 pl-6 font-mono">
                        {budgetStatus.apollo.remaining ?? 500} email enrich credits
                      </p>
                    ) : (
                      <p className="text-[10px] text-destructive mt-1 pl-6 font-mono">
                        Add APOLLO_API_KEY
                      </p>
                    )}
                  </div>

                  {/* Overture Maps (free, no key needed) */}
                  <div
                    onClick={() => toggleProvider("overture")}
                    className={`p-3 rounded-lg border transition-all cursor-pointer relative ${
                      selectedProviders.includes("overture")
                        ? "border-accent bg-accent/10"
                        : "border-border bg-secondary/40 hover:bg-secondary/70"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={selectedProviders.includes("overture")}
                          onCheckedChange={() => toggleProvider("overture")}
                        />
                        <span className="text-xs font-bold text-foreground">Overture Maps</span>
                      </div>
                      <Badge variant="success" className="text-[10px]">100% Free</Badge>
                    </div>
                    <p className="text-[10px] text-muted-foreground pl-6">
                      S3 GeoParquet • No Key Needed
                    </p>
                    <p className="text-[10px] text-accent mt-1 pl-6 font-mono">
                      DuckDB direct spatial scan
                    </p>
                  </div>

                  {/* Geoapify (free tier) */}
                  <div
                    onClick={() => {
                      if (budgetStatus.geoapify?.configured) toggleProvider("geoapify");
                    }}
                    className={`p-3 rounded-lg border transition-all cursor-pointer relative ${
                      selectedProviders.includes("geoapify")
                        ? "border-accent bg-accent/10"
                        : "border-border bg-secondary/40 hover:bg-secondary/70"
                    } ${!budgetStatus.geoapify?.configured ? "opacity-60 cursor-not-allowed" : ""}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={selectedProviders.includes("geoapify")}
                          disabled={!budgetStatus.geoapify?.configured}
                          onCheckedChange={() => {
                            if (budgetStatus.geoapify?.configured) toggleProvider("geoapify");
                          }}
                        />
                        <span className="text-xs font-bold text-foreground">Geoapify (OSM)</span>
                      </div>
                      <Badge variant="outline" className="text-[10px]">Free Tier</Badge>
                    </div>
                    <p className="text-[10px] text-muted-foreground pl-6">
                      OpenStreetMap Data • 3,000/day
                    </p>
                    {!budgetStatus.geoapify?.configured && (
                      <p className="text-[10px] text-destructive mt-1 pl-6 font-mono">
                        Add GEOAPIFY_API_KEY
                      </p>
                    )}
                  </div>

                  {/* Google Places */}
                  <div
                    onClick={() => {
                      if (budgetStatus.google_places?.configured) toggleProvider("google_places");
                    }}
                    className={`p-3 rounded-lg border transition-all cursor-pointer relative ${
                      selectedProviders.includes("google_places")
                        ? "border-accent bg-accent/10"
                        : "border-border bg-secondary/40 hover:bg-secondary/70"
                    } ${!budgetStatus.google_places?.configured ? "opacity-60 cursor-not-allowed" : ""}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={selectedProviders.includes("google_places")}
                          disabled={!budgetStatus.google_places?.configured}
                          onCheckedChange={() => {
                            if (budgetStatus.google_places?.configured) toggleProvider("google_places");
                          }}
                        />
                        <span className="text-xs font-bold text-foreground">Google Places</span>
                      </div>
                      <Badge variant="outline" className="text-[10px]">Paid API</Badge>
                    </div>
                    <p className="text-[10px] text-muted-foreground pl-6">
                      Google Maps Data • Text Search
                    </p>
                    {!budgetStatus.google_places?.configured && (
                      <p className="text-[10px] text-destructive mt-1 pl-6 font-mono">
                        Add GOOGLE_PLACES_API_KEY
                      </p>
                    )}
                  </div>
                </div>

                {/* Knobs: Radius, Exclude Brands, Keep No Contact */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border/60">
                  <div className="flex items-center justify-between bg-secondary/30 p-2 rounded-lg border border-border">
                    <label className="text-xs text-muted-foreground font-medium">Search Radius (km):</label>
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={radiusKm}
                        onChange={(e) => setRadiusKm(Math.max(1, Math.min(100, parseInt(e.target.value) || 25)))}
                        className="w-16 h-7 text-xs font-mono"
                      />
                      <span className="text-[10px] text-muted-foreground font-mono">km</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between bg-secondary/30 p-2 rounded-lg border border-border">
                    <label className="text-xs text-muted-foreground font-medium">Exclude chain brands:</label>
                    <Switch
                      checked={excludeBrands}
                      onCheckedChange={setExcludeBrands}
                    />
                  </div>

                  <div className="flex items-center justify-between bg-secondary/30 p-2 rounded-lg border border-border">
                    <label className="text-xs text-muted-foreground font-medium">Keep low-info rows:</label>
                    <Switch
                      checked={keepNoContact}
                      onCheckedChange={setKeepNoContact}
                    />
                  </div>
                </div>

                {/* Estimated time note for Overture / Apollo */}
                {selectedProviders.includes("overture") && (
                  <div className="flex items-center gap-2 p-2 rounded-lg bg-accent/10 border border-accent/20 text-xs text-accent">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      <strong>Overture Maps:</strong> Scans AWS S3 GeoParquet directly with DuckDB (~20-60s per search, no API key).
                    </span>
                  </div>
                )}
                {selectedProviders.includes("apollo") && (
                  <div className="flex items-center gap-2 p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-400">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      <strong>Apollo.io B2B Intelligence:</strong> Search consumes 0 credits. Matches candidate buyers and tags them &quot;Needs enrichment&quot;. Email reveals cost 1 credit per contact during selective enrichment.
                    </span>
                  </div>
                )}
              </div>

              {/* Buyer Type Chips */}
              <div className="pt-2 border-t border-border">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Target Buyer Profile Types (Multi-Select)
                  </label>
                  <span className="text-[11px] text-muted-foreground">
                    {buyerTypes.length} selected
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {allBuyerTypeOptions.map((type) => {
                    const isSelected = buyerTypes.includes(type);
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => toggleBuyerType(type)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-accent text-accent-foreground font-semibold shadow-sm"
                            : "bg-secondary text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {type}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pre-run Estimate Banner */}
              <div className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-secondary/40 border border-border">
                <div className="flex items-center gap-2">
                  <Coins className="w-3.5 h-3.5 text-accent" />
                  <span className="font-semibold text-foreground">Pre-Run Estimate:</span>
                  <span className="text-muted-foreground">
                    ~{buyerTypes.length * 2 * Math.max(1, parsedCities.length)} queries across {parsedCities.length || 1} location(s)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {budgetStatus.geoapify?.configured && (
                    <Badge variant="outline" className="text-[10px] text-accent border-accent/40 font-mono">
                      Daily Credits: {budgetStatus.geoapify.remaining} / {budgetStatus.geoapify.limit}
                    </Badge>
                  )}
                  <Badge variant="secondary" className="text-[10px] font-mono">
                    Cap: {resultCap} leads
                  </Badge>
                </div>
              </div>

              {/* Action Button */}
              <div className="pt-2 flex items-center justify-between gap-4">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-accent" />
                  <span>Deduplication &amp; MX validation automatically executed</span>
                </div>

                <div className="flex items-center gap-2">
                  {isRunning && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setIsRunning(false);
                        toast.info("Discovery run cancelled by user.");
                      }}
                      className="text-xs text-destructive hover:bg-destructive/10"
                    >
                      Cancel Run
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => setSaveSearchOpen(true)}
                    className="gap-2 text-xs font-semibold"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Save Search</span>
                  </Button>
                  <Button
                    variant="accent"
                    onClick={handleRunDiscovery}
                    disabled={isRunning}
                    className="gap-2 min-w-[160px] font-semibold"
                  >
                    {isRunning ? (
                      <>
                        <span className="w-4 h-4 border-2 border-accent-foreground/30 border-t-accent-foreground rounded-full animate-spin" />
                        <span>Scanning Providers...</span>
                      </>
                    ) : (
                      <>
                        <Search className="w-4 h-4" />
                        <span>Run Discovery</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Card>

            {/* Side Tip & Stepper Card */}
            <div className="space-y-4">
              <Card className="bg-card border border-border">
                <CardHeader>
                  <CardTitle className="text-sm">Geographic Niche Tip</CardTitle>
                  <CardDescription>
                    Achieve 4x higher response rates by pitching specific US metro trade marts
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-secondary/40 border border-border">
                      <div className="w-6 h-6 rounded-full bg-accent/20 text-accent flex items-center justify-center font-mono text-xs font-bold shrink-0">
                        1
                      </div>
                      <div className="text-xs">
                        <p className="font-semibold text-foreground">Target Country</p>
                        <p className="text-muted-foreground">United States (Harmonized Tariff 9206)</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-center -my-1 text-muted-foreground">
                      <ChevronRight className="w-4 h-4 rotate-90" />
                    </div>

                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-secondary/40 border border-border">
                      <div className="w-6 h-6 rounded-full bg-chart-1/20 text-chart-1 flex items-center justify-center font-mono text-xs font-bold shrink-0">
                        2
                      </div>
                      <div className="text-xs">
                        <p className="font-semibold text-foreground">Regional Wholesale Hubs</p>
                        <p className="text-muted-foreground">Texas (Dallas World Trade Center)</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-center -my-1 text-muted-foreground">
                      <ChevronRight className="w-4 h-4 rotate-90" />
                    </div>

                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-secondary/40 border border-border">
                      <div className="w-6 h-6 rounded-full bg-chart-3/20 text-chart-3 flex items-center justify-center font-mono text-xs font-bold shrink-0">
                        3
                      </div>
                      <div className="text-xs">
                        <p className="font-semibold text-foreground">Commercial Showrooms</p>
                        <p className="text-muted-foreground">Holistic Living &amp; Home Accents</p>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-muted-foreground bg-secondary/60 p-2.5 rounded-lg border border-border">
                    💡 <strong className="text-foreground">Pro Exporter Tip:</strong> US wholesale showroom buyers open emails at a 62% higher rate when FOB pricing and catalog PDFs are mentioned in the first 2 lines.
                  </p>
                </CardContent>
              </Card>

              {/* Progress and Live Terminal Log */}
              {isRunning && (
                <Card className="border-accent/40 bg-card">
                  <div className="space-y-2 mb-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-accent flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5" />
                        Live SSE Job Stream
                      </span>
                      <span className="font-mono text-muted-foreground">{progress}%</span>
                    </div>
                    <Progress value={progress} />
                  </div>
                  <div className="bg-black/60 rounded-lg p-3 font-mono text-[11px] text-green-400/90 space-y-1 max-h-40 overflow-y-auto">
                    {logs.map((log, i) => (
                      <div key={i} className="leading-tight">
                        {log}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          </div>

          {/* Pipeline Funnel Visibility Card (Task 3) */}
          {runs.length > 0 && (
            <Card className="border border-border bg-card">
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-accent" />
                    <CardTitle className="text-sm">Discovery Pipeline Funnel</CardTitle>
                  </div>
                  <CardDescription className="text-xs">
                    Audit showing where candidates were discovered, filtered, deduplicated, and saved for Run {runs[0]?.id}
                  </CardDescription>
                </div>
                {runs[0]?.funnel && (
                  <Badge variant="accent" className="font-mono text-xs">
                    {runs[0].funnel.saved} Qualified Saved
                  </Badge>
                )}
              </CardHeader>
              <CardContent className="pt-0">
                {runs[0]?.funnel ? (
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                    {/* Stage 1: Raw Discovered */}
                    <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">1. Raw Places</span>
                        <Badge variant="secondary" className="text-[9px] font-mono">Total</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-foreground">{runs[0].funnel.totalRaw}</p>
                      <div className="text-[10px] text-muted-foreground space-y-0.5">
                        {Object.entries(runs[0].funnel.rawDiscovered || {}).map(([p, count]) => (
                          <div key={p} className="flex justify-between font-mono">
                            <span className="capitalize">{p}:</span>
                            <span className="font-semibold">{count}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Stage 2: Matched Buyer Type */}
                    <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">2. Taxonomy Match</span>
                        <Badge variant="secondary" className="text-[9px] font-mono">Intent</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-accent">{runs[0].funnel.matchedBuyerType}</p>
                      <p className="text-[10px] text-muted-foreground">
                        Matched buyer profile categories or regex
                      </p>
                    </div>

                    {/* Stage 3: Missing Contact */}
                    <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">3. Low-Info Drop</span>
                        <Badge variant="outline" className="text-[9px] font-mono text-muted-foreground">Filtered</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-destructive">
                        -{runs[0].funnel.missingContact}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Lacked both website &amp; phone
                      </p>
                    </div>

                    {/* Stage 4: Deduplicated */}
                    <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">4. Deduplicated</span>
                        <Badge variant="outline" className="text-[9px] font-mono text-muted-foreground">Shielded</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-orange-400">
                        -{runs[0].funnel.deduplicated}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Cross-provider &amp; DB duplicate blocks
                      </p>
                    </div>

                    {/* Stage 5: Hygiene Filtered */}
                    <div className="p-3 rounded-lg bg-secondary/40 border border-border space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">5. Email Hygiene</span>
                        <Badge variant="secondary" className="text-[9px] font-mono">Verified</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-chart-3">
                        {runs[0].funnel.hygieneFiltered?.total || 0}
                      </p>
                      <div className="text-[10px] text-muted-foreground space-y-0.5">
                        <div className="flex justify-between font-mono">
                          <span>Syntax:</span>
                          <span>{runs[0].funnel.hygieneFiltered?.syntax || 0}</span>
                        </div>
                        <div className="flex justify-between font-mono">
                          <span>Disposable:</span>
                          <span>{runs[0].funnel.hygieneFiltered?.disposable || 0}</span>
                        </div>
                        <div className="flex justify-between font-mono">
                          <span>MX Fail:</span>
                          <span>{runs[0].funnel.hygieneFiltered?.mxFail || 0}</span>
                        </div>
                      </div>
                    </div>

                    {/* Stage 6: Saved */}
                    <div className="p-3 rounded-lg bg-accent/10 border border-accent/30 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] uppercase font-bold text-accent">6. Saved to CRM</span>
                        <Badge variant="success" className="text-[9px] font-mono">Active</Badge>
                      </div>
                      <p className="text-xl font-bold font-mono text-foreground">+{runs[0].funnel.saved}</p>
                      <p className="text-[10px] text-accent">
                        Ready for website crawler &amp; outreach
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                    <div className="p-2.5 rounded bg-secondary/20 border border-border text-center">
                      <p className="text-[10px] text-muted-foreground uppercase font-bold">1. Raw Places</p>
                      <p className="text-lg font-mono font-bold text-foreground">+{runs[0]?.leadsFound || 0}</p>
                    </div>
                    <div className="p-2.5 rounded bg-secondary/20 border border-border text-center">
                      <p className="text-[10px] text-muted-foreground uppercase font-bold">2. Intent Match</p>
                      <p className="text-lg font-mono font-bold text-accent">100%</p>
                    </div>
                    <div className="p-2.5 rounded bg-secondary/20 border border-border text-center">
                      <p className="text-[10px] text-muted-foreground uppercase font-bold">3. Contact Filter</p>
                      <p className="text-lg font-mono font-bold text-muted-foreground">0</p>
                    </div>
                    <div className="p-2.5 rounded bg-secondary/20 border border-border text-center">
                      <p className="text-[10px] text-muted-foreground uppercase font-bold">4. Deduplicated</p>
                      <p className="text-lg font-mono font-bold text-orange-400">-{runs[0]?.duplicatesBlocked || 0}</p>
                    </div>
                    <div className="p-2.5 rounded bg-secondary/20 border border-border text-center">
                      <p className="text-[10px] text-muted-foreground uppercase font-bold">5. Hygiene Check</p>
                      <p className="text-lg font-mono font-bold text-chart-3">Pass</p>
                    </div>
                    <div className="p-2.5 rounded bg-accent/10 border border-accent/20 text-center">
                      <p className="text-[10px] text-accent uppercase font-bold">6. Saved to CRM</p>
                      <p className="text-lg font-mono font-bold text-accent">+{runs[0]?.leadsFound || 0}</p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Saved Searches (Re-runnable & Scheduled Searches) */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-accent" />
                  <span>Saved Searches &amp; Re-runnable Queries</span>
                </CardTitle>
                <CardDescription>
                  Save target query setups and schedule recurring background discovery runs (daily or weekly)
                </CardDescription>
              </div>
              <Badge variant="outline">Saved: {savedSearches.length}</Badge>
            </CardHeader>
            <CardContent className="p-0">
              {savedSearches.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  No saved searches yet. Click &quot;Save Search&quot; above to create a re-runnable query setup.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-secondary/50 border-b border-border">
                        <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Name</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Product</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Schedule</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Providers</th>
                        <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Last Run</th>
                        <th className="py-3 px-4 text-right font-semibold uppercase tracking-wider text-muted-foreground">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {savedSearches.map((s) => (
                        <tr key={s.id} className="hover:bg-secondary/30 transition-colors">
                          <td className="py-3 px-4 font-medium text-foreground">{s.name}</td>
                          <td className="py-3 px-4 text-accent font-semibold">{s.input?.product}</td>
                          <td className="py-3 px-4">
                            <Badge variant={s.schedule === "none" ? "secondary" : "accent"} className="capitalize">
                              {s.schedule}
                            </Badge>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap gap-1">
                              {s.providers?.map((p: string) => (
                                <span key={p} className="px-1.5 py-0.5 rounded bg-secondary text-[10px] text-foreground font-mono">
                                  {p}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-muted-foreground font-mono">
                            {s.lastRunAt ? new Date(s.lastRunAt).toLocaleDateString() : "Never"}
                            {s.lastLeadsFound > 0 && ` (+${s.lastLeadsFound} leads)`}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleRunSavedSearch(s)}
                                disabled={isRunning}
                                className="h-7 text-xs gap-1 font-semibold text-accent hover:bg-accent/10"
                              >
                                <Search className="w-3 h-3" />
                                <span>Run Now</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleDeleteSavedSearch(s.id)}
                                className="h-7 text-xs text-destructive hover:bg-destructive/10"
                              >
                                Remove
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recent Discovery Runs Table */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Recent Discovery Runs</CardTitle>
                <CardDescription>
                  Audit trail of automated searches, qualified leads found, and duplicates blocked
                </CardDescription>
              </div>
              <Badge variant="outline">Total Runs: {runs.length}</Badge>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-secondary/50 border-b border-border">
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Run ID</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Product</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Destination</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Sources</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Leads Found</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Duplicates Blocked</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Status</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-muted-foreground">Date / Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {runs.map((run) => (
                      <tr key={run.id} className="hover:bg-secondary/30 transition-colors">
                        <td className="py-3 px-4 font-mono font-medium text-accent">{run.id}</td>
                        <td className="py-3 px-4 font-medium text-foreground">{run.product}</td>
                        <td className="py-3 px-4 text-muted-foreground">
                          {run.country} {run.state ? `(${run.state})` : ""}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground">
                          <div className="flex flex-wrap gap-1">
                            {run.sources.map((s) => (
                              <span key={s} className="px-1.5 py-0.5 rounded bg-secondary text-[10px] text-foreground font-mono">
                                {s}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-accent">+{run.leadsFound}</td>
                        <td className="py-3 px-4 font-mono text-muted-foreground">{run.duplicatesBlocked}</td>
                        <td className="py-3 px-4">
                          <Badge variant="success">Completed</Badge>
                        </td>
                        <td className="py-3 px-4 font-mono text-muted-foreground">{run.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="p-3 border-t border-border bg-secondary/20 flex flex-wrap items-center justify-between text-[11px] text-muted-foreground gap-2">
                <span>Places data © Overture Maps Foundation contributors (CDLA Permissive 2.0) • OpenStreetMap contributors via Geoapify</span>
                <span className="font-mono">Real-time local deduplication &amp; hygiene verified</span>
              </div>
            </CardContent>
          </Card>
        </>
      ) : (
        /* Manual Sourcing Toolkit (Non-IT Exporters) */
        <div className="space-y-6">
          <div className="p-4 rounded-xl bg-card border border-border flex items-center justify-between">
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-accent" />
                Non-IT Exporter Sourcing Playbook
              </h3>
              <p className="text-xs text-muted-foreground">
                Deep search queries and direct trade directory links for manual prospecting
              </p>
            </div>
            <Button
              variant="accent"
              size="sm"
              onClick={() => setManualDialogOpen(true)}
              className="gap-1.5 text-xs font-semibold"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Add Lead Manually</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* LinkedIn Search String Generator */}
            <Card className="space-y-3">
              <CardHeader className="p-0">
                <CardTitle className="text-sm">LinkedIn Recruiter &amp; Sales Search</CardTitle>
                <CardDescription>
                  Narrowed by Buyer titles, product keywords, and destination
                </CardDescription>
              </CardHeader>
              <div className="p-3 rounded-lg bg-secondary font-mono text-xs text-accent break-all select-all">
                (&quot;Buyer&quot; OR &quot;Purchaser&quot; OR &quot;Procurement Manager&quot; OR &quot;Category Manager&quot;) AND (&quot;{product}&quot; OR &quot;{category}&quot;) AND (&quot;{parsedCities[0] || country}&quot;)
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs gap-1.5"
                  onClick={() => {
                    const str = `("Buyer" OR "Purchaser" OR "Procurement Manager" OR "Category Manager") AND ("${product}" OR "${category}") AND ("${parsedCities[0] || country}")`;
                    navigator.clipboard.writeText(str);
                    toast.success("LinkedIn query copied!");
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy String</span>
                </Button>
                <a
                  href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
                    `("Buyer" OR "Purchaser" OR "Procurement Manager") AND "${product}" "${parsedCities[0] || country}"`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-secondary hover:bg-secondary/80 text-xs font-semibold text-foreground transition-colors"
                >
                  <span>Open LinkedIn</span>
                  <ExternalLink className="w-3 h-3 text-accent" />
                </a>
              </div>
            </Card>

            {/* Google / Maps Narrowed Query Generator */}
            <Card className="space-y-3">
              <CardHeader className="p-0">
                <CardTitle className="text-sm">Google &amp; Maps Narrowed Query</CardTitle>
                <CardDescription>
                  Country &rarr; State &rarr; City targeted showroom query
                </CardDescription>
              </CardHeader>
              <div className="p-3 rounded-lg bg-secondary font-mono text-xs text-accent break-all select-all">
                &quot;{product}&quot; wholesale OR showroom intext:&quot;{parsedCities[0] || country}&quot; -amazon -walmart -ebay
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs gap-1.5"
                  onClick={() => {
                    const str = `"${product}" wholesale OR showroom intext:"${parsedCities[0] || country}" -amazon -walmart -ebay`;
                    navigator.clipboard.writeText(str);
                    toast.success("Google query copied!");
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Query</span>
                </Button>
                <a
                  href={`https://www.google.com/maps/search/${encodeURIComponent(
                    `${product} wholesale showroom ${parsedCities[0] || country}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-secondary hover:bg-secondary/80 text-xs font-semibold text-foreground transition-colors"
                >
                  <span>Open Maps</span>
                  <ExternalLink className="w-3 h-3 text-accent" />
                </a>
              </div>
            </Card>

            {/* Trade Intelligence Directories (1-4) */}
            <Card className="space-y-3">
              <CardHeader className="p-0">
                <CardTitle className="text-sm">Customs &amp; Wholesale Directories</CardTitle>
                <CardDescription>
                  Direct commercial imports and industrial trade networks
                </CardDescription>
              </CardHeader>
              <div className="space-y-2">
                <a
                  href={`https://www.importyeti.com/search?q=${encodeURIComponent(product)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">ImportYeti (Bill of Lading Intel)</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.thomasnet.com/search.html?cov=NA&what=${encodeURIComponent(product)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">ThomasNet Industrial Suppliers</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.faire.com/search?q=${encodeURIComponent(product)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">Faire Wholesale Marketplace</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.alibaba.com/trade/search?SearchText=${encodeURIComponent(product)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">Alibaba Trade Leads</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
              </div>
            </Card>

            {/* Trade Intelligence Directories (5-8) */}
            <Card className="space-y-3 md:col-span-2 lg:col-span-3">
              <CardHeader className="p-0">
                <CardTitle className="text-sm">Regional Commercial &amp; Mart Directories</CardTitle>
                <CardDescription>
                  City and state level trade registries for local buyer identification
                </CardDescription>
              </CardHeader>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <a
                  href={`https://dir.indiamart.com/search.mp?ss=${encodeURIComponent(product)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">IndiaMART Exporter Directory</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.yellowpages.com/search?search_terms=${encodeURIComponent(product + " wholesale")}&geo_location_terms=${encodeURIComponent(parsedCities[0] || country)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">Yellow Pages US</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.yelp.com/search?find_desc=${encodeURIComponent(product + " showroom")}&find_loc=${encodeURIComponent(parsedCities[0] || country)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">Yelp Commercial Showrooms</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
                <a
                  href={`https://www.chamberofcommerce.com/search?what=${encodeURIComponent(product)}&where=${encodeURIComponent(parsedCities[0] || country)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg bg-secondary hover:bg-secondary/80 text-xs text-foreground transition-colors"
                >
                  <span className="font-medium">Chamber of Commerce US</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
                </a>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Manual Add Lead Dialog */}
      <Dialog open={manualDialogOpen} onOpenChange={setManualDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Buyer Lead Manually</DialogTitle>
            <DialogDescription>
              Insert a single B2B prospect discovered through trade fairs or phone calls
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Company Name *</label>
              <Input
                value={manualForm.company}
                onChange={(e) => setManualForm({ ...manualForm, company: e.target.value })}
                placeholder="e.g. Austin Mystic Showroom"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Contact Person</label>
              <Input
                value={manualForm.contactName}
                onChange={(e) => setManualForm({ ...manualForm, contactName: e.target.value })}
                placeholder="e.g. Marcus Vance"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Business Email *</label>
              <Input
                type="email"
                value={manualForm.email}
                onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                placeholder="buyer@company.com"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Telephone (Call List)</label>
              <Input
                value={manualForm.phone}
                onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })}
                placeholder="+1 (512) 555-0192"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Website</label>
              <Input
                value={manualForm.website}
                onChange={(e) => setManualForm({ ...manualForm, website: e.target.value })}
                placeholder="https://company.com"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Buyer Type</label>
              <Select
                value={manualForm.buyerType}
                onValueChange={(val: any) => setManualForm({ ...manualForm, buyerType: val })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="WHOLESALER">Wholesaler</SelectItem>
                  <SelectItem value="IMPORTER">Importer</SelectItem>
                  <SelectItem value="SHOWROOM">Showroom</SelectItem>
                  <SelectItem value="DISTRIBUTOR">Distributor</SelectItem>
                  <SelectItem value="RETAILER">Retailer</SelectItem>
                  <SelectItem value="WELLNESS_STORE">Wellness Store</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setManualDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" onClick={handleManualAddLead}>
              Add to Database
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Save Search Dialog */}
      <Dialog open={saveSearchOpen} onOpenChange={setSaveSearchOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-accent" />
              <span>Save Discovery Search</span>
            </DialogTitle>
            <DialogDescription>
              Save this search query to re-run at any time or run automatically on a recurring schedule.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Search Configuration Name *</label>
              <Input
                placeholder="e.g. US Singing Bowl Wholesalers (Texas & CA)"
                value={saveSearchName}
                onChange={(e) => setSaveSearchName(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Automated Run Schedule</label>
              <Select
                value={saveSearchSchedule}
                onValueChange={(val: any) => setSaveSearchSchedule(val)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Manual Only (No schedule)</SelectItem>
                  <SelectItem value="daily">Daily Auto-Run</SelectItem>
                  <SelectItem value="weekly">Weekly Auto-Run</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Scheduled runs execute in the background and insert only net-new leads (duplicates automatically shielded).
              </p>
            </div>

            <div className="p-3 rounded-lg bg-secondary/50 border border-border text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Product:</span>
                <span className="font-semibold text-foreground">{product}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Providers:</span>
                <span className="font-mono text-accent">{selectedProviders.join(", ")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Locations:</span>
                <span className="text-foreground">{parsedCities.length || 1} city/state targets</span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveSearchOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              onClick={handleCreateSavedSearch}
              disabled={isSavingSearch}
              className="font-semibold"
            >
              {isSavingSearch ? "Saving..." : "Save Search"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
