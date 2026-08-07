interface SummaryPanelProps {
  summary: string;
  error: string;
  loading: boolean;
  disabled: boolean;
  onSummarize(): Promise<void>;
}

export function SummaryPanel({
  summary,
  error,
  loading,
  disabled,
  onSummarize,
}: SummaryPanelProps) {
  return (
    <section className="summary-panel" aria-labelledby="summary-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Host LLM</p>
          <h2 id="summary-heading">Summary</h2>
        </div>
        <button
          type="button"
          disabled={disabled || loading}
          onClick={() => void onSummarize()}
        >
          {loading ? "Summarizing…" : "Summarize"}
        </button>
      </div>
      {error ? <p className="error-message">{error}</p> : null}
      {summary ? (
        <p className="summary-panel__content">{summary}</p>
      ) : (
        <p className="summary-panel__placeholder">
          Your sampling-backed summary will appear here.
        </p>
      )}
    </section>
  );
}

