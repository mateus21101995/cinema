import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountArea } from "@/components/account/account-area";
import { Exchange } from "@/components/account/exchange";
import { Loading } from "@/components/badges";

export const metadata: Metadata = { title: "Trocar sessão" };

export default function ExchangePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <AccountArea active="/conta/bilhetes">
      <Suspense fallback={<Loading />}>
        <ExchangeFor params={params} />
      </Suspense>
    </AccountArea>
  );
}

async function ExchangeFor({ params }: { params: Promise<{ id: string }> }) {
  return <Exchange orderId={(await params).id} />;
}
