import { Box, Button, Card, CardContent, Container, Stack, Typography } from "@mui/material";
import { Link } from "react-router";
import { requireSuperuser } from "../auth/route-permissions.server";
import type { Route } from "./+types/_app.admin";

export const middleware: Route.MiddlewareFunction[] = [requireSuperuser];

const sections = [
  { title: "Users", text: "Accounts, staff access and credentials", path: "/manage/users" },
  { title: "Tags", text: "Names, colors and post usage", path: "/manage/tags" },
  { title: "Comments", text: "Review hidden comments and manage pinned comments", path: "/manage/comments" },
  { title: "Moderation rules", text: "Maintain content rules and reanalyze published posts", path: "/manage/moderation" },
  { title: "Archive inspection", text: "Inspect posts, likes, follows, notifications, warnings, and audit history", path: "/manage/records/posts" },
  { title: "Maintenance", text: "Moderation totals, mail delivery, and retained records", path: "/manage/maintenance" },
  { title: "Reports", text: "Review user reports and their outcomes", path: "/reports" },
  { title: "Report reasons", text: "Maintain the reasons shown on report forms", path: "/reports/reasons" },
  { title: "Contact inbox", text: "Read and close site messages", path: "/contact/inbox" },
  { title: "Site settings", text: "Identity, bot protection, email and policies", path: "/settings" },
];

export default function AdminHome() {
  return <Container maxWidth="lg" sx={{ py: 4 }}>
    <Typography variant="h4" component="h1" gutterBottom>Administration</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Manage the site through the web app.</Typography>
    <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" } }}>
      {sections.map((section) => <Card key={section.path}><CardContent>
        <Stack spacing={1} alignItems="flex-start">
          <Typography variant="h6">{section.title}</Typography>
          <Typography color="text.secondary">{section.text}</Typography>
          <Button component={Link} to={section.path} variant="outlined">Open {section.title.toLowerCase()}</Button>
        </Stack>
      </CardContent></Card>)}
    </Box>
  </Container>;
}
