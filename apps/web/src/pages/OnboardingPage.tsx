import type { TopicId } from "@cleartube/shared";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { TopicPicker } from "../components/TopicPicker";

export function OnboardingPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<TopicId[]>(user?.topics ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      setUser(await api.setInterests({ topics: selected }));
      navigate("/feed", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
      setBusy(false);
    }
  }

  return (
    <section className="narrow">
      <h1>What are you into{user ? `, ${user.displayName}` : ""}?</h1>
      <p className="muted">
        Your feed only shows these topics. Pick a few things you'd genuinely like to learn more
        about. You can change them any time.
      </p>
      <TopicPicker selected={selected} onChange={setSelected} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button
        type="button"
        className="primary"
        disabled={selected.length === 0 || busy}
        onClick={() => void save()}
      >
        {busy ? "Saving…" : "Start watching"}
      </button>
    </section>
  );
}
