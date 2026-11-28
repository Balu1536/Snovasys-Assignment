import { AuthProvider } from "@/components/AuthProvider";
import EventsPageContent from "@/components/EventsPageContent";

export default function HomePage() {
  return (
    <AuthProvider>
      <EventsPageContent />
    </AuthProvider>
  );
}
