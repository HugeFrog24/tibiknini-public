import { data, type ActionFunctionArgs } from "react-router";
import Contact from "../components/Contact";
import { requireSameOrigin } from "../auth/account.server";
import { ContactInputError, createContactMessage, readContactForm } from "../content/site-communication.server";

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  try {
    requireSameOrigin(request);
    const values = await readContactForm(request);
    await createContactMessage(request, values);
    return { success: true };
  } catch (error) {
    if (error instanceof ContactInputError) return data({ errors: error.fields }, { status: error.status });
    if (error instanceof Response && error.status < 500) {
      return data({ errors: { general: await error.text() } }, { status: error.status });
    }
    console.error("Contact submission failed:", error);
    return data({ errors: { general: "Could not save your message. Please try again." } }, { status: 503 });
  }
}

export default function ContactPage() {
  return <Contact />;
}
