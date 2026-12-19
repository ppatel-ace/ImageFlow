import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { CheckCircle2, FileSpreadsheet, Loader2, Upload, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";

type ExcelInfo = { fileName: string | null };

type ImportRow = {
  id: string;
  importedAt: string;
  fileName: string;
  sizeBytes: number;
  rowsProcessed: number;
  success: boolean;
  error: string | null;
  userEmail: string;
  userName: string;
};

type ImportHistory = { items: ImportRow[]; databaseConfigured: boolean };

type ImportResult = {
  success: boolean;
  message?: string;
  fileName?: string;
  rowsProcessed?: number;
};

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `${res.status} ${res.statusText}`), { status: res.status });
  return data as T;
}

function mb(bytes: number): string {
  return bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

export default function ExcelImportPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const info = useQuery<ExcelInfo>({
    queryKey: ["excel-info"],
    queryFn: () => get<ExcelInfo>("/api/excel-info"),
  });

  const history = useQuery<ImportHistory, Error & { status?: number }>({
    queryKey: ["excel-import-history"],
    queryFn: () => get<ImportHistory>("/api/admin/excel-import/history"),
  });

  if (history.error?.status === 403) {
    return (
      <Shell>
        <Card className="p-6 text-sm">Admin only. Ask IT to add you to an ImageFlow admin group.</Card>
      </Shell>
    );
  }

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setResult(null);
    try {
      const form = new FormData();
      form.append("excelFile", file);
      const res = await fetch("/api/admin/excel-import", {
        method: "POST",
        credentials: "include",
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
      if (!res.ok || !data.success) {
        const message = data?.message || data?.error || `${res.status} ${res.statusText}`;
        setResult({ success: false, message });
        toast({ title: "Import failed", description: message, variant: "destructive" });
        return;
      }
      setResult(data);
      toast({ title: "Work orders updated", description: `${data.rowsProcessed?.toLocaleString()} rows from ${data.fileName}` });
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      await queryClient.invalidateQueries({ queryKey: ["excel-info"] });
      await queryClient.invalidateQueries({ queryKey: ["excel-import-history"] });
      await queryClient.invalidateQueries();
    } catch (err) {
      const message = (err as Error).message;
      setResult({ success: false, message });
      toast({ title: "Import failed", description: message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Card className="space-y-2 p-4 sm:p-6">
        <h2 className="text-lg font-medium">Current work-order data</h2>
        <p className="text-sm text-muted-foreground" data-testid="text-current-excel">
          {info.isLoading ? (
            "Loading…"
          ) : info.data?.fileName ? (
            <>
              Loaded file: <code className="rounded bg-muted px-1 py-0.5">{info.data.fileName}</code>
            </>
          ) : (
            "No workbook loaded yet — upload one below or use Check for Updates on the Upload tab."
          )}
        </p>
      </Card>

      <Card className="space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-medium">Upload Sage Open Orders workbook</h2>
        <p className="text-sm text-muted-foreground">
          The file is parsed in memory and never stored on the server. It updates the same work-order list as
          &ldquo;Check for Updates&rdquo; — the next SFTP sync will replace it with the newest Sage export.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="block w-full text-sm file:mr-3 file:min-h-12 file:rounded-md file:border-0 file:bg-primary file:px-4 file:py-2 file:text-sm file:font-medium file:text-primary-foreground"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            data-testid="input-excel-file"
          />
          <Button
            type="button"
            size="lg"
            className="min-h-12 shrink-0 sm:min-h-14"
            disabled={!file || busy}
            onClick={() => void upload()}
            data-testid="button-excel-import"
          >
            {busy ? (
              <>
                <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Importing…
              </>
            ) : (
              <>
                <Upload className="mr-2 h-5 w-5" /> Import work orders
              </>
            )}
          </Button>
        </div>
        {result ? (
          <p
            className={`flex items-center gap-2 text-sm ${result.success ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}
            data-testid="text-import-result"
          >
            {result.success ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            {result.success
              ? `Imported ${result.rowsProcessed?.toLocaleString()} work-order rows from ${result.fileName}`
              : result.message}
          </p>
        ) : null}
      </Card>

      <Card className="space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-medium">Recent imports</h2>
        {history.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : history.data?.databaseConfigured === false ? (
          <p className="text-sm text-muted-foreground">Import history needs Postgres (DATABASE_URL).</p>
        ) : (history.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No manual imports recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Rows</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(history.data?.items ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-xs">{new Date(row.importedAt).toLocaleString()}</TableCell>
                    <TableCell className="max-w-[16rem] break-all text-xs">{row.fileName}</TableCell>
                    <TableCell className="text-xs">{mb(row.sizeBytes)}</TableCell>
                    <TableCell className="text-xs">{row.rowsProcessed.toLocaleString()}</TableCell>
                    <TableCell className="text-xs">
                      {row.success ? (
                        <span className="text-green-700 dark:text-green-400">Success</span>
                      ) : (
                        <span className="text-red-600 dark:text-red-400">Failed{row.error ? ` — ${row.error}` : ""}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">{row.userName || row.userEmail}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <FileSpreadsheet className="h-5 w-5" /> Work-order Excel import
        </h1>
        <Link href="/" className="text-sm text-primary underline">
          Back to ImageFlow
        </Link>
      </div>
      {children}
    </div>
  );
}
