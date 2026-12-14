import * as React from "react";
import { useFetcher } from "react-router";
import { toast } from "react-toastify";

type TargetType = "post" | "comment" | "user";
type ReportResponse = {
  status?: string;
  error?: string;
  fields?: Record<string, string>;
};

export function useReportSubmission(onSuccess: () => void) {
  const fetcher = useFetcher<ReportResponse>();
  const [error, setError] = React.useState("");
  const key = React.useRef(crypto.randomUUID());
  const lastBody = React.useRef("");
  const handled = React.useRef<ReportResponse | undefined>(undefined);
  const onSuccessRef = React.useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  React.useEffect(() => {
    const data = fetcher.data;
    if (fetcher.state !== "idle" || !data || data === handled.current) return;
    handled.current = data;
    if (data.status === "completed") {
      key.current = crypto.randomUUID();
      lastBody.current = "";
      setError("");
      toast.success("Report submitted for review.");
      onSuccessRef.current();
    } else {
      setError(data.fields?.reason_id || data.fields?.description || data.error || "Report failed");
    }
  }, [fetcher.data, fetcher.state]);

  function submit(targetType: TargetType, targetId: number, reasonId: number, description: string) {
    if (fetcher.state !== "idle") return;
    const body = JSON.stringify({ targetType, targetId, reasonId, description: description.trim() });
    if (body !== lastBody.current) key.current = crypto.randomUUID();
    lastBody.current = body;
    setError("");
    fetcher.submit({
      target_type: targetType, target_id: targetId, reason_id: reasonId,
      description: description.trim(), idempotency_key: key.current,
    }, { method: "post", encType: "application/json", action: "/content/reports" });
  }

  return { submit, error, clearError: () => setError(""), pending: fetcher.state !== "idle" };
}
