import { Alert, Box, Button, Card, CardContent, Container, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useActionData, useLoaderData,
  type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireSameOrigin } from "../auth/account.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { AdminContentInputError, deleteAdminTag, listAdminTags, readAdminForm, saveAdminTag } from "../content/admin-content.server";
import type { Route } from "./+types/_app.admin.tags";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const search = (url.searchParams.get("q") || "").trim();
  return data(await listAdminTags(request, page, search), { headers: { "cache-control": "no-store" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    const form = await readAdminForm(request, ["intent", "id", "name", "color"]);
    const intent = form.get("intent");
    if (intent === "create") await saveAdminTag(request, { name: form.get("name"), color: form.get("color") });
    else if (intent === "save") await saveAdminTag(request,
      { name: form.get("name"), color: form.get("color") }, form.get("id") || "");
    else if (intent === "delete") await deleteAdminTag(request, form.get("id") || "");
    else throw new AdminContentInputError({ intent: "Choose an action" });
    return data({ success: true, intent, error: "" }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AdminContentInputError) return data({ success: false, intent: "", error: Object.values(error.fields).join("; ") },
      { status: error.status });
    if (error instanceof Response) return data({ success: false, intent: "", error: await error.text() }, { status: error.status });
    console.error("Tag administration failed:", error);
    return data({ success: false, intent: "", error: "Could not save tag" }, { status: 503 });
  }
}

export default function AdminTags() {
  const { tags, count, page, search, page_count: pageCount } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return <Container maxWidth="md" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Typography variant="h4" component="h1" gutterBottom>Tags</Typography>
    <Typography color="text.secondary" sx={{ mb: 2 }}>{count} tags</Typography>
    {result?.error && <Alert severity="error" sx={{ mb: 2 }}>{result.error}</Alert>}
    {result?.success && <Alert severity="success" sx={{ mb: 2 }}>Tag {result.intent === "delete" ? "deleted" : "saved"}.</Alert>}
    <Form method="get" action="/manage/tags"><Stack direction="row" spacing={1} sx={{ mb: 3 }}>
      <TextField name="q" label="Search tags" defaultValue={search} size="small" />
      <Button type="submit" variant="outlined">Search</Button>
    </Stack></Form>
    <Card sx={{ mb: 3 }}><CardContent><Typography variant="h6" gutterBottom>Add tag</Typography>
      <Form method="post" action="/manage/tags"><Stack spacing={2}>
        <TextField name="name" label="New tag name" inputProps={{ maxLength: 50 }} required />
        <TextField name="color" label="New tag color" type="color" defaultValue="#000000" required />
        <Box><Button type="submit" name="intent" value="create" variant="contained">Add tag</Button></Box>
      </Stack></Form>
    </CardContent></Card>
    <Stack spacing={2}>
      {tags.map((tag) => <Card key={`${tag.id}:${tag.name}:${tag.color}`}><CardContent>
        <Typography variant="subtitle1" gutterBottom>Tag #{tag.id} · {tag.post_count} posts</Typography>
        <Form method="post" action={`/manage/tags?q=${encodeURIComponent(search)}&page=${page}`}><input type="hidden" name="id" value={tag.id} />
          <Stack spacing={2}>
            <TextField name="name" label={`Name for tag ${tag.id}`} defaultValue={tag.name}
              inputProps={{ maxLength: 50 }} required />
            <TextField name="color" label={`Color for tag ${tag.id}`} type="color"
              defaultValue={tag.color.length === 4 ? `#${tag.color.slice(1).split("").map((ch) => ch + ch).join("")}` : tag.color} required />
            <Box><Button type="submit" name="intent" value="save" variant="outlined">Save tag</Button></Box>
          </Stack>
        </Form>
        <Form method="post" action={`/manage/tags?q=${encodeURIComponent(search)}&page=${page}`} onSubmit={(event) => {
          if (!window.confirm(`Delete ${tag.name} and remove it from ${tag.post_count} posts?`)) event.preventDefault();
        }}><input type="hidden" name="id" value={tag.id} />
          <Button type="submit" name="intent" value="delete" color="error" sx={{ mt: 1 }}>Delete tag</Button>
        </Form>
      </CardContent></Card>)}
      {tags.length === 0 && <Typography>No tags found.</Typography>}
    </Stack>
    <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
      {page > 1 && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page - 1}`}>Previous</Button>}
      {page < pageCount && <Button component={Link} to={`?q=${encodeURIComponent(search)}&page=${page + 1}`}>Next</Button>}
    </Stack>
  </Container>;
}
