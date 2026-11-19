import { errorText } from "../api/errors";
import { NotFoundIllustration } from "../components/illustrations";
import { useNavigate, useRouteError } from "react-router-dom";
import { EmptyState } from "../components";

// Catches render/loader throws per-route (errorElement). Never shows the
// raw error to the user -- logged for diagnosis, not displayed.
export function ErrorPage() {
  const error = useRouteError();
  const navigate = useNavigate();

  if (error) {
    console.error({ scope: "frontend.route", code: "render_failed" });
  }

  return (
    <EmptyState icon={<NotFoundIllustration />}
      message={errorText(error, "Go to Dashboard and try opening this page again.")}
      actionLabel="Go to Dashboard"
      onAction={() => navigate("/")}
    />
  );
}
