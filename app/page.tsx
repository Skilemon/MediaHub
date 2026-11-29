import { redirect } from "next/navigation";
import { isInitialized } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function HomePage() {
  redirect(isInitialized() ? "/login" : "/setup");
}
