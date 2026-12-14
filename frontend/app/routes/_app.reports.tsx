import { useLoaderData, type LoaderFunctionArgs } from "react-router";
import ReportsList from "../components/ReportsList";
import { listStaffReports } from "../content/staff-moderation.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const rawPage = new URL(request.url).searchParams.get("page");
  const page = rawPage === null ? 1 : /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  return { reports: await listStaffReports(request, page), page };
}

export default function ReportsPage() {
  const { reports, page } = useLoaderData<typeof loader>();
  return <ReportsList reports={reports} page={page} />;
}
