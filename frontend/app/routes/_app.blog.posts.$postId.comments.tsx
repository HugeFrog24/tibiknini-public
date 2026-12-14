import * as React from "react";
import { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { listPostComments } from "../content/comments.server";

export async function loader({ params, request }: LoaderFunctionArgs) {
  const { postId } = params;
  
  if (!postId) {
    throw new Response("Post ID is required", { status: 400 });
  }

  try {
    const commentPage = await listPostComments(postId, request);
    const comments = commentPage.results;
    return { comments };
  } catch (error) {
    if (error instanceof Response) throw error;
    console.error("Error loading comments:", error);
    throw new Response("Error loading comments", { status: 500 });
  }
}

export default function PostComments() {
  const { comments } = useLoaderData<typeof loader>();
  const structuredData = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Comment",
    commentCount: comments.length,
    comments: comments.map((comment: any) => ({
      "@type": "Comment",
      text: comment.content,
      author: {
        "@type": "Person",
        name: comment.author.username,
      },
      dateCreated: comment.pub_date,
    })),
  }).replace(/</g, "\\u003c");
  
  return (
    <div>
      {/* Comments are rendered by the BlogPostComments component client-side */}
      {/* This loader provides initial data for SEO purposes */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: structuredData,
        }}
      />
    </div>
  );
}
