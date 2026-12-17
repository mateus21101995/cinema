import type { Metadata } from "next";
import { AccountArea } from "@/components/account/account-area";
import { Tickets } from "@/components/account/tickets";

export const metadata: Metadata = { title: "Os meus bilhetes" };

/** Também abre sem internet (service worker em public/sw.js e bilhetes guardados no dispositivo). */
export default function TicketsPage() {
  return (
    <AccountArea active="/conta/bilhetes" offline>
      <Tickets />
    </AccountArea>
  );
}
