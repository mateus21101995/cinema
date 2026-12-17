export const AgeBadge = ({ rating }: { rating: number }) => (
  <span className="rounded bg-white px-1.5 py-0.5 text-xs font-bold text-ink">M/{rating}</span>
);

export const Rating = ({ value }: { value: number | null }) =>
  value === null ? null : (
    <span className="text-xs font-semibold text-warn">
      <span aria-hidden>★</span> <span className="sr-only">Avaliação </span>
      {value.toFixed(1).replace(".", ",")}
    </span>
  );

export const Loading = ({ className = "h-96" }: { className?: string }) => (
  <div role="status" className={`animate-pulse rounded-2xl bg-card ${className}`}>
    <span className="sr-only">A carregar…</span>
  </div>
);
