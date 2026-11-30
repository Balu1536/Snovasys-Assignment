import { AuthProvider } from "@/components/AuthProvider";
import EventsPageContent from "@/components/EventsPageContent";

export default function EventsPage() {
  return (
    <AuthProvider>
      <EventsPageContent />
    </AuthProvider>
  );
}
