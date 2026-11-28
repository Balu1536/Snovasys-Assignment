import { AuthProvider } from "@/components/AuthProvider";
import Navbar from "@/components/Navbar";
import SignupForm from "@/components/SignupForm";

export default function SignupPage() {
  return (
    <AuthProvider>
      <Navbar />
      <SignupForm />
    </AuthProvider>
  );
}
