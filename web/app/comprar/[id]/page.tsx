import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { Checkout } from "@/components/checkout/checkout";

export const metadata: Metadata = { title: "Comprar bilhetes", robots: { index: false } };

export default function BuyPage({ params }: PageProps<"/comprar/[id]">) {
  return (
    <Suspense fallback={<Loading className="m-4 h-[40rem]" />}>
      <Buy params={params} />
    </Suspense>
  );
}

async function Buy({ params }: { params: Promise<{ id: string }> }) {
  return <Checkout sessionId={(await params).id} />;
}
