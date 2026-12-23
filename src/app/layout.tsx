import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "School Pay ERP",
  authors: [{ name: "Muhammad Zain Khan" }],
  creator: "Muhammad Zain Khan",
  description:
    "Multi-tenant school ERP for admissions, fees, attendance, academics and family communication.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection(); // a page stored at build time would carry no nonce, and its scripts would be refused
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
