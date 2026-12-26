// ExportGap — shown when a PDF export left remote content out: names each item and offers the
// export again with remote content.
export function ExportGap({ gap, onAllow, onClose }) {
  return (
    <section className="wi-gap" role="status" aria-label="Left out of the PDF">
      <strong>{gap.text} (v{gap.version})</strong>
      <ul className="wi-gap__refs">{gap.refs.map((ref) => <li key={ref}>{ref}</li>)}</ul>
      <p>
        You can load them for this export. Do that only for a document you trust: its page can then
        reach any address this machine can, including internal ones.
      </p>
      <div className="wi-gap__actions">
        <button className="wi-btn wi-btn--ghost" onClick={onClose}>Dismiss</button>
        <button className="wi-btn" onClick={onAllow}>Export again with remote content</button>
      </div>
    </section>
  );
}
