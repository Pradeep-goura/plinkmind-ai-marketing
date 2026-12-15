import { redirect } from "next/navigation";

// Ember and the AI CMO are one team on one page. Old links to Ads Studio land on its tab.
export default function AdsPage() {
  redirect("/cmo?tab=ads");
}
