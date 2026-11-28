import { AuthProvider } from "@/components/AuthProvider";
import LedgerDashboard from "@/components/LedgerDashboard";

export default function LedgerPage() {
  return (
    <AuthProvider>
      <LedgerDashboard />
    </AuthProvider>
  );
}
