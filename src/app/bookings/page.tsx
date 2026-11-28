import { AuthProvider } from "@/components/AuthProvider";
import Navbar from "@/components/Navbar";
import BookingsPageContent from "@/components/BookingsPageContent";

export default function BookingsPage() {
  return (
    <AuthProvider>
      <Navbar />
      <main className="container">
        <BookingsPageContent />
      </main>
    </AuthProvider>
  );
}
