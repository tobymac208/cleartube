/** A labelled input with an optional hint and an accessible error message. */
export function Field(props: {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  hint?: string;
  error: string | undefined;
  defaultValue?: string;
}) {
  const describedBy = props.error
    ? `${props.name}-error`
    : props.hint
      ? `${props.name}-hint`
      : undefined;
  const id = `field-${props.name}`;
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        name={props.name}
        type={props.type ?? "text"}
        autoComplete={props.autoComplete}
        defaultValue={props.defaultValue}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy}
        required
      />
      {props.error ? (
        <span id={`${props.name}-error`} className="error small">
          {props.error}
        </span>
      ) : (
        props.hint && (
          <span id={`${props.name}-hint`} className="muted small">
            {props.hint}
          </span>
        )
      )}
    </div>
  );
}
