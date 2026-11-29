import { redirect } from "next/navigation";
import { isInitialized } from "@/lib/config";
import { SetupWizard } from "./setup-wizard";

export const dynamic = "force-dynamic";

export default function SetupPage() {
  if (isInitialized()) redirect("/login");
  return <SetupWizard />;
}
