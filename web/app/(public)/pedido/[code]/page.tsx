import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { OrderView } from "@/components/order-view";
import { one, type SearchParams } from "@/lib/search-params";

// O endereço contém o token de acesso: não indexar nem enviar a outros sites.
export const metadata: Metadata = { title: "O teu pedido", robots: { index: false }, referrer: "no-referrer" };

export default function OrderPage({ params, searchParams }: PageProps<"/pedido/[code]">) {
  return (
    <div className="mx-auto max-w-4xl px-4 pt-10">
      <Suspense fallback={<Loading />}>
        <View params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function View({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: SearchParams }) {
  return <OrderView code={(await params).code} accessToken={one((await searchParams).t) ?? ""} />;
}
