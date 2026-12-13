import { useParams, Link } from "react-router-dom";
import { useAnalytics } from "@/api/analytics.queries";
import { DeviceChart } from "@/components/DeviceChart";
import { BACKEND_URL } from "@/config/env";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ArrowLeft,
  MousePointerClick,
  Calendar,
  User,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";

export default function AnalyticsPage() {
  const { code } = useParams<{ code: string }>();
  if (!code) return <div className="p-8 text-center text-muted-foreground">Invalid URL Code</div>;

  const { data, isLoading, error, refetch, isRefetching } = useAnalytics(code);

  if (isLoading)
    return (
      <div className="p-8 flex items-center justify-center min-h-[50vh]">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 border-3 border-primary border-t-transparent rounded-full animate-spin" />
          <div className="text-muted-foreground font-medium">Loading analytics…</div>
        </div>
      </div>
    );

  if (error || !data)
    return (
      <div className="p-12 flex flex-col items-center justify-center text-center space-y-4">
        <div className="p-3 bg-destructive/10 text-destructive rounded-full">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-semibold">Analytics Not Found</h2>
        <p className="text-muted-foreground">
          The link might depend on an old ID or hasn't been created yet.
        </p>
        <Button asChild variant="outline">
          <Link to="/dashboard">Back to Dashboard</Link>
        </Button>
      </div>
    );

  const shortLink = `${BACKEND_URL}/${data.url.customAlias || data.url.shortCode}`;

  const devices = Object.entries(data.devices || {}).map(([type, count]) => ({
    type,
    count: Number(count),
  }));

  return (
    <div className="space-y-8 max-w-7xl mx-auto p-8">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-6">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="rounded h-8 w-8 p-0"
          >
            <Link to="/dashboard">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Analytics & Stats</h1>
            <div className="flex items-center text-xs text-muted-foreground gap-2 mt-1">
              <span className="font-mono bg-muted px-1.5 py-0.5 rounded text-foreground">
                {data.url.customAlias || data.url.shortCode}
              </span>
              <span>/</span>
              <a
                href={shortLink}
                target="_blank"
                rel="noreferrer"
                className="hover:text-foreground transition-colors font-mono"
              >
                {shortLink}
              </a>
            </div>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          disabled={isRefetching}
          className="gap-2 h-8 text-xs rounded border-border"
        >
          <RefreshCw
            className={`h-3 w-3 ${isRefetching ? "animate-spin" : ""}`}
          />
          {isRefetching ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {/* Overview Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <OverviewCard
          title="Total Clicks"
          value={data.totalClicks}
          icon={MousePointerClick}
        />
        <OverviewCard
          title="Last Accessed"
          value={
            data.lastAccessed
              ? new Date(data.lastAccessed).toLocaleString()
              : "Never"
          }
          icon={Calendar}
          subtext="UTC"
        />
        <OverviewCard
          title="Bot Traffic"
          value={data.bots}
          icon={User}
          subtext="Filtered"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-7">
        {/* Device Chart */}
        <Card className="lg:col-span-4 border border-border bg-card shadow-none rounded-sm">
          <CardHeader className="py-4 px-6 border-b border-border bg-muted/20">
            <CardTitle className="text-sm font-medium">Device Distribution</CardTitle>
            <CardDescription className="text-xs">Visitor hardware types</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center min-h-[280px] items-center p-6">
            {devices.length > 0 ? (
              <DeviceChart data={devices} />
            ) : (
              <div className="text-muted-foreground text-xs flex flex-col items-center gap-2">
                <MousePointerClick className="h-6 w-6 opacity-20" />
                No device data recorded yet
              </div>
            )}
          </CardContent>
        </Card>

        {/* Operating Systems Table */}
        <Card className="lg:col-span-3 border border-border bg-card shadow-none rounded-sm">
          <CardHeader className="py-4 px-6 border-b border-border bg-muted/20">
            <CardTitle className="text-sm font-medium">Operating Systems</CardTitle>
            <CardDescription className="text-xs">Top platforms</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow className="hover:bg-transparent border-border">
                  <TableHead className="py-2.5 px-6 text-xs font-medium">OS</TableHead>
                  <TableHead className="py-2.5 px-6 text-xs font-medium text-right">Clicks</TableHead>
                  <TableHead className="py-2.5 px-6 text-xs font-medium text-right">Share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.osStats.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={3}
                      className="text-center py-8 text-muted-foreground text-xs"
                    >
                      No data available
                    </TableCell>
                  </TableRow>
                ) : (
                  data.osStats.map((o) => (
                    <TableRow key={o.os} className="border-border">
                      <TableCell className="py-3 px-6 text-xs font-medium">{o.os}</TableCell>
                      <TableCell className="py-3 px-6 text-xs font-mono text-right tabular-nums">
                        {o.count}
                      </TableCell>
                      <TableCell className="py-3 px-6 text-xs font-mono text-muted-foreground text-right tabular-nums">
                        {data.totalClicks > 0
                          ? `${((o.count / data.totalClicks) * 100).toFixed(1)}%`
                          : "0%"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Country Stats */}
      <Card className="border border-border bg-card shadow-none rounded-sm">
        <CardHeader className="py-4 px-6 border-b border-border bg-muted/20">
          <CardTitle className="text-sm font-medium">Locations</CardTitle>
          <CardDescription className="text-xs">Geographic origin of clicks</CardDescription>
        </CardHeader>
        <CardContent className="p-6">
          {data.countries.length === 0 ? (
            <div className="text-center py-4 text-muted-foreground text-xs">
              No location data available
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.countries.map((c) => (
                <div
                  key={c.country}
                  className="flex items-center gap-2 bg-muted/30 px-2.5 py-1 rounded text-xs border border-border font-mono"
                >
                  <span className="font-medium text-foreground">{c.country || "Unknown"}</span>
                  <span className="text-muted-foreground">({c.count})</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function OverviewCard({
  title,
  value,
  icon: Icon,
  subtext,
}: {
  title: string;
  value: string | number;
  icon: any;
  subtext?: string;
}) {
  return (
    <Card className="border border-border bg-card shadow-none rounded-sm p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{title}</p>
          <div className="text-xl font-mono text-foreground mt-1 tabular-nums">{value}</div>
          {subtext && (
            <p className="text-[10px] text-muted-foreground mt-0.5">{subtext}</p>
          )}
        </div>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </div>
    </Card>
  );
}
