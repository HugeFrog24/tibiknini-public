import * as React from "react";
import { LoaderFunctionArgs, MetaFunction, redirect } from "react-router";
import { useLoaderData } from "react-router";
import slugify from "slugify";
import BlogPostDetail from "../components/BlogPostDetail";
import { fetchPublicBlogPost } from "../utils/server-fetch";
import { listPostComments } from "../content/comments.server";
import { listReportReasons } from "../content/reports.server";
import type { LoaderData } from "../routes/_app";

export async function loader({ params, request }: LoaderFunctionArgs) {
  const { postId, slug } = params;
  
  if (!postId) {
    throw new Response("Post ID is required", { status: 400 });
  }

  try {
    // Fetch post, comments, and report reasons in parallel
    const [post, commentsData, reportReasonsData] = await Promise.all([
      fetchPublicBlogPost(postId, request),
      listPostComments(postId, request),
      listReportReasons(request)
    ]);
    
    // Generate the expected slug from the post title using slugify
    // This handles Unicode characters properly, including Cyrillic and Chinese
    const expectedSlug = slugify(post.title, {
      lower: true,        // Convert to lower case
      strict: true,       // Strip special characters except replacement
      locale: 'vi',       // Use Vietnamese locale for better Unicode handling
      trim: true          // Trim leading/trailing replacement chars
    });

    // If the provided slug doesn't match the expected slug, redirect to the correct URL
    // This ensures SEO benefits while keeping post loading based on ID
    if (slug !== expectedSlug) {
      return redirect(`/blog/posts/${postId}/${expectedSlug}`);
    }

    console.log('🔍 DEBUG: Loader fetched data:');
    console.log('🔍 DEBUG: Post:', post.title);
    console.log('🔍 DEBUG: Comments count:', commentsData.results?.length || 0);
    console.log('🔍 DEBUG: Report reasons count:', reportReasonsData.length);

    return {
      post,
      comments: commentsData.results || [],
      reportReasons: reportReasonsData
    };
  } catch (error) {
    if (error instanceof Response) throw error;
    console.error("Error loading blog post:", error);
    throw new Response("Error loading blog post", { status: 500 });
  }
}

export const meta: MetaFunction<typeof loader, { 'routes/_app': LoaderData }> = ({ data, matches }) => {
  const parentData = matches.find(
    (match) => match.id === "routes/_app"
  )?.data as LoaderData | undefined;
  
  const siteName = parentData?.siteData?.site_name || "Tibiknini";

  if (!data?.post) {
    return [
      { title: `Post Not Found - ${siteName}` },
      { name: "description", content: "This blog post could not be found." }
    ];
  }

  const post = data.post;
  const title = `${post.title} - ${siteName}`;
  
  return [
    { title },
    { name: "description", content: post.summary || post.title },
    // OpenGraph tags
    { property: "og:title", content: title },
    { property: "og:description", content: post.summary || post.title },
    { property: "og:type", content: "article" },
    { property: "og:site_name", content: siteName },
    { property: "article:published_time", content: post.pub_date },
    { property: "article:modified_time", content: post.pub_date },
    { property: "article:author", content: post.author.username },
    // Twitter Card tags
    { name: "twitter:card", content: "summary" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: post.summary || post.title },
    { name: "twitter:site", content: `@${siteName.replace(/\s+/g, '')}` }
  ];
};

export default function BlogPost() {
  const { post, comments, reportReasons } = useLoaderData<typeof loader>();
  
  return <BlogPostDetail post={post} comments={comments} reportReasons={reportReasons} />;
}
