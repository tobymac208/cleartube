import { MAX_TOPICS, TOPICS, type TopicId } from "@cleartube/shared";

interface Props {
  selected: TopicId[];
  onChange(next: TopicId[]): void;
}

export function TopicPicker({ selected, onChange }: Props) {
  const atMax = selected.length >= MAX_TOPICS;
  function toggle(id: TopicId) {
    onChange(selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id]);
  }

  return (
    <fieldset className="topic-picker">
      <legend className="visually-hidden">Interests</legend>
      <p className="muted small" aria-live="polite">
        {selected.length} of {MAX_TOPICS} selected
      </p>
      <div className="topic-grid">
        {TOPICS.map((t) => {
          const on = selected.includes(t.id);
          return (
            <button
              key={t.id}
              type="button"
              className={`topic-chip${on ? " on" : ""}`}
              aria-pressed={on}
              disabled={!on && atMax}
              onClick={() => toggle(t.id)}
            >
              <span aria-hidden="true">{t.emoji}</span> {t.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
