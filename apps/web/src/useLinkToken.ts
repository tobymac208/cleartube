import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

/** Read the one-time token from the link, then drop it from the address bar and history. */
export function useLinkToken(): string | null {
  const [params] = useSearchParams();
  const [token] = useState(() => params.get("token"));
  const navigate = useNavigate();
  useEffect(() => {
    if (params.has("token")) void navigate({ search: "" }, { replace: true });
  }, [params, navigate]);
  return token;
}
