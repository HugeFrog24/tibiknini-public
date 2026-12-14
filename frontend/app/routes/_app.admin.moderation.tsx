import { Alert, Box, Button, Card, CardContent, Checkbox, Container, FormControlLabel,
  MenuItem, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useActionData, useLoaderData,
  type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireSameOrigin } from "../auth/account.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { readAdminForm } from "../content/admin-content.server";
import { AdminRuleInputError, importDefaultAdminRules, listAdminRules, reanalyzeAdminBatch,
  reanalyzeAdminPost, saveAdminRule } from "../content/admin-moderation.server";
import type { Route } from "./+types/_app.admin.moderation";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  return data(await listAdminRules(request, page, (url.searchParams.get("q") || "").trim()),
    { headers: { "cache-control": "no-store" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    const form = await readAdminForm(request,
      ["intent", "id", "word", "severity", "is_regex", "is_active", "description", "post_id", "after"]);
    const intent = form.get("intent");
    if (intent === "create" || intent === "save") {
      await saveAdminRule(request, {
        word: form.get("word"), severity: form.get("severity"),
        is_regex: form.has("is_regex"), is_active: form.has("is_active"),
        description: form.get("description"),
      }, intent === "save" ? form.get("id") || "" : undefined);
      return data({ success: "Rule saved.", error: "", nextAfter: null as number | null },
        { headers: { "cache-control": "no-store" } });
    }
    if (intent === "reanalyze-post") {
      const result = await reanalyzeAdminPost(request, form.get("post_id") || "");
      return data({ success: `Post #${result.id} reanalyzed; score ${result.score}${result.hidden ? "; automatically hidden" : ""}.`,
        error: "", nextAfter: null as number | null }, { headers: { "cache-control": "no-store" } });
    }
    if (intent === "reanalyze-batch") {
      const result = await reanalyzeAdminBatch(request, form.get("after") || "0");
      return data({ success: `${result.processed} posts reanalyzed; ${result.hidden} met the auto-hide threshold.`,
        error: "", nextAfter: result.next_after }, { headers: { "cache-control": "no-store" } });
    }
    if (intent === "import-defaults") {
      const result = await importDefaultAdminRules(request);
      return data({ success: `${result.imported} default rules imported; ${result.skipped} already present.`,
        error: "", nextAfter: null as number | null }, { headers: { "cache-control": "no-store" } });
    }
    throw new AdminRuleInputError({ intent: "Choose an action" });
  } catch (error) {
    if (error instanceof AdminRuleInputError) return data({ success: "", error: Object.values(error.fields).join("; "),
      nextAfter: null as number | null }, { status: error.status });
    if (error instanceof Response) return data({ success: "", error: await error.text(), nextAfter: null as number | null },
      { status: error.status });
    console.error("Moderation administration failed:", error);
    return data({ success: "", error: "Could not complete the moderation action", nextAfter: null as number | null },
      { status: 503 });
  }
}

const severities = ["low", "medium", "high", "critical"];

export default function AdminModeration() {
  const { rules, count, page, page_count: pageCount, search } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const query = `q=${encodeURIComponent(search)}&page=${page}`;
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Typography variant="h4" component="h1" gutterBottom>Moderation rules</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>{count} rules</Typography>
    {result?.error && <Alert severity="error" sx={{ mb: 2 }}>{result.error}</Alert>}
    {result?.success && <Alert severity="success" sx={{ mb: 2 }}>{result.success}</Alert>}
    <Form method="get" action="/manage/moderation"><Stack direction="row" spacing={1} sx={{ mb: 3 }}>
      <TextField name="q" label="Search rules" defaultValue={search} size="small" />
      <Button type="submit" variant="outlined">Search</Button>
    </Stack></Form>
    <Card sx={{ mb: 3 }}><CardContent><Typography variant="h6" gutterBottom>Add rule</Typography>
      <Form method="post" action="/manage/moderation"><Stack spacing={2}>
        <TextField name="word" label="Word or pattern" inputProps={{ maxLength: 100 }} required />
        <TextField name="severity" label="Severity" select defaultValue="medium" sx={{ maxWidth: 200 }}>
          {severities.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}
        </TextField>
        <TextField name="description" label="Description" multiline minRows={2} />
        <Stack direction="row" spacing={2}>
          <FormControlLabel control={<Checkbox name="is_regex" />} label="Regular expression" />
          <FormControlLabel control={<Checkbox name="is_active" defaultChecked />} label="Active" />
        </Stack>
        <Box><Button type="submit" name="intent" value="create" variant="contained">Add rule</Button></Box>
      </Stack></Form>
    </CardContent></Card>
    <Card sx={{ mb: 3 }}><CardContent><Typography variant="h6" gutterBottom>Default rules</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Import the bundled default moderation rules. Existing rules are left as they are; newly imported active rules
        apply to future publishing. Run reanalysis below if you want to check older posts.
      </Typography>
      <Form method="post" action="/manage/moderation" onSubmit={(event) => {
        if (!window.confirm("Import the bundled active moderation rules?")) event.preventDefault();
      }}>
        <Button type="submit" name="intent" value="import-defaults" variant="outlined">Import default rules</Button>
      </Form>
    </CardContent></Card>
    <Stack spacing={2}>
      {rules.map((rule) => <Card key={`${rule.id}:${rule.last_modified_at}`}><CardContent>
        <Typography variant="h6" gutterBottom>Rule #{rule.id}</Typography>
        <Form method="post" action={`/manage/moderation?${query}`}><input type="hidden" name="id" value={rule.id} />
          <Stack spacing={2}>
            <TextField name="word" label={`Word or pattern for rule ${rule.id}`} defaultValue={rule.word}
              inputProps={{ maxLength: 100 }} required />
            <TextField name="severity" label="Severity" select defaultValue={rule.severity} sx={{ maxWidth: 200 }}>
              {severities.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}
            </TextField>
            <TextField name="description" label="Description" defaultValue={rule.description} multiline minRows={2} />
            <Stack direction="row" spacing={2}>
              <FormControlLabel control={<Checkbox name="is_regex" defaultChecked={rule.is_regex} />} label="Regular expression" />
              <FormControlLabel control={<Checkbox name="is_active" defaultChecked={rule.is_active} />} label="Active" />
            </Stack>
            <Box><Button type="submit" name="intent" value="save" variant="outlined">Save rule</Button></Box>
          </Stack>
        </Form>
      </CardContent></Card>)}
      {rules.length === 0 && <Typography>No rules found.</Typography>}
    </Stack>
    <Stack direction="row" spacing={2} sx={{ mt: 3, mb: 4 }}>
      {page > 1 && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page - 1}`}>Previous</Button>}
      {page < pageCount && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page + 1}`}>Next</Button>}
    </Stack>
    <Card><CardContent><Typography variant="h6" gutterBottom>Reanalyze published posts</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>Reanalysis can hide a post when it meets the current rules. It does not automatically reveal a post that was hidden earlier.</Typography>
      <Form method="post" action="/manage/moderation"><Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 2 }}>
        <TextField name="post_id" label="Post ID" type="number" size="small" inputProps={{ min: 1 }} required />
        <Button type="submit" name="intent" value="reanalyze-post" variant="outlined">Reanalyze post</Button>
      </Stack></Form>
      <Form method="post" action="/manage/moderation">
        <input type="hidden" name="after" value={result?.nextAfter ?? 0} />
        <Button type="submit" name="intent" value="reanalyze-batch" variant="outlined">
          {result?.nextAfter ? "Analyze next five posts" : "Start batch reanalysis"}
        </Button>
      </Form>
    </CardContent></Card>
  </Container>;
}
