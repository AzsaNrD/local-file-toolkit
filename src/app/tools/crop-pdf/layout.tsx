import type { Metadata } from "next";
import { pageTitle } from "@/lib/tools";

export const metadata: Metadata = { title: pageTitle("crop-pdf") };

export default function ToolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
