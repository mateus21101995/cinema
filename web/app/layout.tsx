import type { Metadata, Viewport } from "next";
import { Inter, Poppins } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["600", "700"] });

export const metadata: Metadata = {
  title: { default: "Cinema", template: "%s · Cinema" },
  description: "Programação e bilhetes do Cinema. Escolhe o lugar, paga e entra com o QR code.",
};

export const viewport: Viewport = { themeColor: "#060a12", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt" className={`${inter.variable} ${poppins.variable} antialiased`}>
      <body className="flex min-h-dvh flex-col">
        <div aria-hidden className="h-1 shrink-0 bg-rainbow" />
        {children}
      </body>
    </html>
  );
}
