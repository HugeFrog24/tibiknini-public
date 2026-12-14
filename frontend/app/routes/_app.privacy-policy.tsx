import { data, useLoaderData } from 'react-router';
import { Container, Typography, Paper, Box } from "@mui/material";
import ReactMarkdown from 'react-markdown';
import React from 'react';
import { readPolicy } from "../content/site-communication.server";
import rehypeSlug from 'rehype-slug';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import { Link as MuiLink } from '@mui/material';

export async function loader() {
  return data(await readPolicy("privacy"), { headers: { "cache-control": "no-store" } });
}

export function headers({ parentHeaders }: { parentHeaders: Headers }) {
  parentHeaders.set("Cache-Control", "no-store");
  return parentHeaders;
}

export default function PrivacyPolicy() {
  const data = useLoaderData<typeof loader>();
  return (
    <Container maxWidth="md">
      <Paper sx={{ p: 4, my: 4 }}>
        <Typography variant="h4" component="h1" gutterBottom>
          {data.title}
        </Typography>
        <Typography variant="subtitle1" color="text.secondary" gutterBottom>
          Last updated: {new Date(data.last_updated).toLocaleDateString("en-US", {
            timeZone: "UTC"
          })}
        </Typography>
        <Box sx={{ mt: 4 }}>
          <ReactMarkdown
            components={{
              a: ({ href, children }) => (
                <MuiLink href={href} sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                  {children}
                </MuiLink>
              ),
            }}
            rehypePlugins={[
              rehypeSlug,
              [rehypeAutolinkHeadings, { behavior: 'wrap' }]
            ]}
          >
            {data.content}
          </ReactMarkdown>
        </Box>
      </Paper>
    </Container>
  );
}
