import type { Metadata } from "next";
import { pageTitle } from "@/lib/tools";

export const metadata: Metadata = { title: pageTitle("office-to-pdf") };

export default function ToolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
