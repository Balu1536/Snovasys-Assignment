import { AuthProvider } from "@/components/AuthProvider";
import Navbar from "@/components/Navbar";
import EventsPageContent from "@/components/EventsPageContent";

export default function HomePage() {
  return (
    <AuthProvider>
      <Navbar />
      <main className="container">
        <EventsPageContent />
      </main>
    </AuthProvider>
  );
}
