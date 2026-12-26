import type { Metadata } from "next";
import { pageTitle } from "@/lib/tools";

export const metadata: Metadata = { title: pageTitle("convert-image") };

export default function ToolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
