import { lazy, Suspense, useEffect, useState } from "react";
import { useSiteContent } from "../lib/siteContent";
import { setTextOverrides } from "../lib/textOverrides";

const TextEditor = lazy(() => import("./TextEditor"));

// Applies texts edited in the admin panel. Admins also get an "edit texts" button.
export default function TextOverrides() {
  const content = useSiteContent();
  const [admin, setAdmin] = useState(false);
  useEffect(() => { if (content?.texts) setTextOverrides(content.texts); }, [content]);
  useEffect(() => { try { setAdmin(localStorage.getItem("rl_cms") === "1"); } catch { /* storage unavailable */ } }, []);
  return admin ? <Suspense fallback={null}><TextEditor initial={content?.texts ?? []} /></Suspense> : null;
}
