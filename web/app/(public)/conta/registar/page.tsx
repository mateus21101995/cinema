import type { Metadata } from "next";
import { Register } from "@/components/account/register";

export const metadata: Metadata = { title: "Criar conta" };

export default function RegisterPage() {
  return <Register />;
}
