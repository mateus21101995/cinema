import type { Metadata } from "next";
import { BoxOffice } from "@/components/admin/sales/box-office";

export const metadata: Metadata = { title: "Bilheteira" };

export default function Page() {
  return <BoxOffice />;
}
