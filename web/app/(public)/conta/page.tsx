import type { Metadata } from "next";
import { AccountArea } from "@/components/account/account-area";
import { Overview } from "@/components/account/overview";

export const metadata: Metadata = { title: "A minha conta" };

export default function AccountPage() {
  return (
    <AccountArea active="/conta">
      <Overview />
    </AccountArea>
  );
}
