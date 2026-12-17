"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="text-2xl">Não conseguimos carregar esta página</h1>
      <p className="mt-2 text-muted">Pode ser uma falha passageira da ligação.</p>
      <button onClick={retry} className="btn btn-primary mt-6">
        Tentar de novo
      </button>
    </div>
  );
}
