import { Alert, Box, Button, Card, CardContent, Checkbox, Container, FormControlLabel,
  MenuItem, Stack, TextField, Typography } from "@mui/material";
import { data, Form, Link, useActionData, useLoaderData,
  type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import slugify from "slugify";
import { requireSameOrigin } from "../auth/account.server";
import { requireSuperuser } from "../auth/route-permissions.server";
import { AdminContentInputError, listAdminComments, readAdminForm, saveAdminComment } from "../content/admin-content.server";
import type { Route } from "./+types/_app.admin.comments";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawPage = url.searchParams.get("page") || "1";
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const state = url.searchParams.get("state") || "all";
  const search = (url.searchParams.get("q") || "").trim();
  return data(await listAdminComments(request, page, state, search), { headers: { "cache-control": "no-store" } });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    requireSameOrigin(request);
    const form = await readAdminForm(request, ["id", "hidden", "pinned"]);
    await saveAdminComment(request, form.get("id") || "", {
      hidden: form.has("hidden"), pinned: form.has("pinned"),
    });
    return data({ success: true, error: "" }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof AdminContentInputError) return data({ success: false,
      error: Object.values(error.fields).join("; ") }, { status: error.status });
    if (error instanceof Response) return data({ success: false, error: await error.text() }, { status: error.status });
    console.error("Comment administration failed:", error);
    return data({ success: false, error: "Could not save comment" }, { status: 503 });
  }
}

export default function AdminComments() {
  const { comments, count, page, page_count: pageCount, state, search } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const query = `state=${encodeURIComponent(state)}&q=${encodeURIComponent(search)}`;
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Button component={Link} to="/manage" sx={{ mb: 2 }}>Back to administration</Button>
    <Typography variant="h4" component="h1" gutterBottom>Comments</Typography>
    <Typography color="text.secondary" sx={{ mb: 2 }}>{count} comments in this view</Typography>
    {result?.error && <Alert severity="error" sx={{ mb: 2 }}>{result.error}</Alert>}
    {result?.success && <Alert severity="success" sx={{ mb: 2 }}>Comment saved.</Alert>}
    <Form method="get" action="/manage/comments"><Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 3 }}>
      <TextField name="state" label="Comment state" select defaultValue={state} size="small" sx={{ minWidth: 150 }}>
        <MenuItem value="all">All</MenuItem><MenuItem value="visible">Visible</MenuItem>
        <MenuItem value="hidden">Hidden</MenuItem><MenuItem value="pinned">Pinned</MenuItem>
      </TextField>
      <TextField name="q" label="Search comments" defaultValue={search} size="small" />
      <Button type="submit" variant="outlined">Filter</Button>
    </Stack></Form>
    <Stack spacing={2}>
      {comments.map((comment) => <Card key={`${comment.id}:${comment.hidden}:${comment.pinned}`}><CardContent>
        <Typography variant="subtitle1">
          Comment #{comment.id} by <Link to={`/users/${encodeURIComponent(comment.author_name)}`}>{comment.author_name}</Link>
        </Typography>
        <Typography color="text.secondary" variant="body2">
          On <Link to={`/blog/posts/${comment.blog_post_id}/${slugify(comment.post_title, { lower: true, strict: true, locale: "vi", trim: true })}`}>{comment.post_title}</Link>
          {" · "}{new Date(comment.pub_date).toISOString().slice(0, 16).replace("T", " ")} UTC
        </Typography>
        <Typography sx={{ my: 2, whiteSpace: "pre-wrap" }}>{comment.content}</Typography>
        <Form method="post" action={`/manage/comments?${query}`}><input type="hidden" name="id" value={comment.id} />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }}>
            <FormControlLabel control={<Checkbox name="hidden" defaultChecked={comment.hidden} />} label="Hidden" />
            <FormControlLabel control={<Checkbox name="pinned" defaultChecked={comment.pinned} />} label="Pinned" />
            <Box><Button type="submit" variant="outlined">Save comment</Button></Box>
          </Stack>
        </Form>
      </CardContent></Card>)}
      {comments.length === 0 && <Typography>No comments found.</Typography>}
    </Stack>
    <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
      {page > 1 && <Button component={Link} to={`?${query}&page=${page - 1}`}>Previous</Button>}
      {page < pageCount && <Button component={Link} to={`?${query}&page=${page + 1}`}>Next</Button>}
    </Stack>
  </Container>;
}
