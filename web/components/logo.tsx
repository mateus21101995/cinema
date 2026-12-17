import Image from "next/image";
import Link from "next/link";

export function Logo() {
  return (
    <Link href="/" className="shrink-0">
      <Image src="/logo.png" alt="Cinema, início" width={424} height={120} className="h-10 w-auto" preload />
    </Link>
  );
}
