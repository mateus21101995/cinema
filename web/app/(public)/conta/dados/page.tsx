import type { Metadata } from "next";
import { AccountArea } from "@/components/account/account-area";
import { ProfileForms } from "@/components/account/profile";

export const metadata: Metadata = { title: "Os meus dados" };

export default function ProfilePage() {
  return (
    <AccountArea active="/conta/dados">
      <ProfileForms />
    </AccountArea>
  );
}
