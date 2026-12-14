import * as React from "react";
import { LoaderFunctionArgs, MetaFunction, redirect } from "react-router";
import { useLoaderData } from "react-router";
import { Box } from "@mui/material";
import ProfileDetail from "../components/ProfileDetail";
import { getProfilePage } from "../content/profiles.server";
import { viewerFrom } from "../content/posts.server";
import { listReportReasons } from "../content/reports.server";


export async function loader({ params, request }: LoaderFunctionArgs) {
  const { username } = params;
  
  if (!username) {
    throw new Response("Username is required", { status: 400 });
  }

  try {
    // If the route is /users/me, redirect to the actual username route
    if (username === 'me') {
      const viewer = await viewerFrom(request);
      if (!viewer) {
        return redirect('/login');
      }
      return redirect(`/users/${viewer.username}`);
    }

    const [page, reportReasonsData] = await Promise.all([
      getProfilePage(request, username),
      listReportReasons(request)
    ]);

    return {
      ...page,
      reportReasons: reportReasonsData
    };
  } catch (error: any) {
    if (error instanceof Response) throw error;
    console.error("Error loading user profile:", error);
    throw new Response("Error loading user profile", { status: 500 });
  }
}

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data?.user) {
    return [
      { title: "User Not Found" },
      { name: "description", content: "This user profile could not be found." }
    ];
  }

  const user = data.user;
  const title = `${user.username}'s Profile`;
  const description = `Check out ${user.username}'s profile and blog posts`;

  return [
    { title },
    { name: "description", content: description },
    // OpenGraph tags
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:type", content: "profile" },
    { property: "og:image", content: user.image || "/default-profile-image.jpg" },
    { property: "profile:username", content: user.username },
    // Twitter Card tags
    { name: "twitter:card", content: "summary" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: user.image || "/default-profile-image.jpg" }
  ];
};

export default function UserProfile() {
  const { user, authenticatedUser, bio, followers, following, isFollowing, reportReasons } = useLoaderData<typeof loader>();
  
  return (
    <Box sx={{ p: 2 }}>
      <ProfileDetail initialUser={user} authenticatedUser={authenticatedUser}
        initialBio={bio} initialFollowers={followers} initialFollowing={following}
        initialIsFollowing={isFollowing} reportReasons={reportReasons} />
    </Box>
  );
}
