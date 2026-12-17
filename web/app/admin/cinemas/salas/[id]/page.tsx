import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { RoomPage } from "@/components/admin/catalog/room-page";

export const metadata: Metadata = { title: "Sala e mapa de lugares" };
export const instant = false;

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Loading className="h-96" />}>
      <RoomPage params={params} />
    </Suspense>
  );
}
