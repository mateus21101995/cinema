import type { Metadata } from "next";
import { AccountArea } from "@/components/account/account-area";
import { Points } from "@/components/account/points";

export const metadata: Metadata = { title: "Cinema Fã" };

export default function PointsPage() {
  return (
    <AccountArea active="/conta/pontos">
      <Points />
    </AccountArea>
  );
}
